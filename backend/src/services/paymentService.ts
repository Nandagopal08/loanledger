import crypto from 'node:crypto';
import { Request } from 'express';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { allocatePayment, settlementQuote, classifyPayment, totalOutstanding, Allocation, formatINR, SettlementQuote } from '../engine';
import { db } from '../db/client';
import { instalments, payments, receipts, borrowers, users, toState, nextCode, populate, PaymentRow } from '../db/repo';
import { withTransaction, isUniqueViolation } from '../db/transaction';
import { loadLoanForUser, recomputeLoan, saveLoan } from './loanService';
import { getSettings, lateFeePolicy } from './settingsService';
import { audit } from './auditService';
import { notify, notifyAdmins } from './notificationService';
import { conflict, badRequest } from '../utils/errors';
import { today, businessDateOf } from '../utils/dates';

export interface CollectBody {
  loanId: string;
  amount: number; // paise
  method: 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER';
  reference?: string;
  remarks?: string;
  /** Client-generated UUID per submit attempt. Re-sending the same key never records twice. */
  idempotencyKey: string;
  /** 'SETTLEMENT' closes the loan using the early-closure quote. */
  mode?: 'AUTO' | 'SETTLEMENT';
  /** Set when the user confirms a second identical payment within 2 minutes is intended. */
  confirmDuplicate?: boolean;
}

const LIVE = ['ACTIVE', 'OVERDUE'];
const RECEIPT_COLS = ['receiptNumber', 'payment', 'loan', 'borrower', 'issuedBy', 'issuedAt', 'snapshot', 'createdAt', 'updatedAt'];

/** A payment with its receipt embedded, as the API returns it. */
export async function paymentWithReceipt(where: { id?: string; idempotencyKey?: string }) {
  const cond = where.id ? eq(payments._id, where.id) : eq(payments.idempotencyKey, where.idempotencyKey!);
  const rows: Array<PaymentRow & Record<string, unknown>> = await db.select().from(payments).where(cond);
  await populate(rows, 'receipt', receipts, RECEIPT_COLS);
  return rows[0];
}

export async function quoteSettlement(req: Request, loanRef: string): Promise<SettlementQuote & { outstanding: number }> {
  const settings = await getSettings();
  return withTransaction(async (tx) => {
    const loan = await loadLoanForUser(req, loanRef, tx, true);
    if (!LIVE.includes(loan.status)) throw conflict(`Loan is ${loan.status}`);
    // refresh balances (and late fees, if enabled) before quoting
    const { instalments: insts } = await recomputeLoan(loan, tx, today(), lateFeePolicy(settings));
    const states = insts.map(toState);
    const q = settlementQuote(states, today(), loan.disbursementDate ?? loan.startDate);
    return { ...q, outstanding: totalOutstanding(states) };
  });
}

export async function collectPayment(req: Request, body: CollectBody) {
  if (body.method !== 'CASH' && !body.reference?.trim() && body.method !== 'OTHER') {
    throw badRequest(`A transaction reference is required for ${body.method.replace('_', ' ').toLowerCase()} payments`);
  }
  const existing = await paymentWithReceipt({ idempotencyKey: body.idempotencyKey });
  if (existing) return { payment: existing, duplicate: true };

  const settings = await getSettings();
  const policy = lateFeePolicy(settings);
  const asOf = today();
  const now = new Date();

  let result;
  try {
    result = await withTransaction(async (tx) => {
      // The loan row lock serialises payments on this loan; after it is granted,
      // re-check the key: a concurrent submit with the same key may have committed.
      const loan = await loadLoanForUser(req, body.loanId, tx, true);
      const [raced] = await tx.select({ _id: payments._id }).from(payments).where(eq(payments.idempotencyKey, body.idempotencyKey));
      if (raced) return { racedPaymentId: raced._id };
      if (!LIVE.includes(loan.status)) {
        throw conflict(loan.status === 'APPROVED' ? 'Loan has not been disbursed yet' : `Payments cannot be recorded on a ${loan.status.toLowerCase()} loan`);
      }
      if (!body.confirmDuplicate) {
        const [recent] = await tx
          .select({ paymentId: payments.paymentId, paidAt: payments.paidAt })
          .from(payments)
          .where(and(eq(payments.loan, loan._id), eq(payments.amount, body.amount), eq(payments.receivedBy, req.user!._id), gt(payments.paidAt, new Date(now.getTime() - 2 * 60 * 1000))))
          .limit(1);
        if (recent) {
          throw conflict(`An identical payment of ${formatINR(body.amount)} was recorded ${Math.round((now.getTime() - recent.paidAt.getTime()) / 1000)}s ago (${recent.paymentId}). Confirm to record another.`, { code: 'POSSIBLE_DUPLICATE', paymentId: recent.paymentId });
        }
      }
      const { instalments: insts } = await recomputeLoan(loan, tx, asOf, policy);
      const states = insts.map(toState);
      const previousOutstanding = totalOutstanding(states);

      let allocations: Array<Allocation & { interestWaived: number }>;
      let type: 'REGULAR' | 'PARTIAL' | 'ADVANCE' | 'FULL_SETTLEMENT';
      if (body.mode === 'SETTLEMENT') {
        if (!settings.loans.allowEarlySettlement) throw conflict('Early settlement is disabled in settings');
        const q = settlementQuote(states, asOf, loan.disbursementDate ?? loan.startDate);
        if (q.amount !== body.amount) {
          throw conflict(`Settlement amount is ${formatINR(q.amount)}; the quote may have changed. Refresh and try again.`, { code: 'QUOTE_CHANGED', quote: q });
        }
        allocations = q.lines.map((l) => ({ id: l.id, number: l.number, lateFee: l.lateFee, interest: l.interest, principal: l.principal, interestWaived: l.interestWaived, total: l.lateFee + l.interest + l.principal }));
        type = 'FULL_SETTLEMENT';
      } else {
        type = classifyPayment(states, body.amount, asOf);
        allocations = allocatePayment(states, body.amount).map((a) => ({ ...a, interestWaived: 0 }));
      }

      for (const a of allocations) {
        if (a.total + a.interestWaived === 0) continue;
        await tx
          .update(instalments)
          .set({
            lateFeePaid: sql`${instalments.lateFeePaid} + ${a.lateFee}`,
            interestPaid: sql`${instalments.interestPaid} + ${a.interest}`,
            principalPaid: sql`${instalments.principalPaid} + ${a.principal}`,
            interestWaived: sql`${instalments.interestWaived} + ${a.interestWaived}`,
            paidAt: now,
            updatedAt: now,
          })
          .where(and(eq(instalments._id, a.id), eq(instalments.loan, loan._id)));
      }
      const loanBefore = { ...loan };
      if (body.mode === 'SETTLEMENT') loan.closureType = 'EARLY_SETTLEMENT';
      loan.lastPaymentAt = now;
      await saveLoan(tx, loan, loanBefore);
      await recomputeLoan(loan, tx, asOf, policy);
      const currentOutstanding = loan.outstandingTotal;

      const paymentId = await nextCode('PAY', 8, tx);
      const receiptNumber = await nextCode('RCP', 6, tx, true);
      const paymentUuid = crypto.randomUUID();
      const receiptUuid = crypto.randomUUID();
      const principalComponent = allocations.reduce((s, a) => s + a.principal, 0);
      const interestComponent = allocations.reduce((s, a) => s + a.interest, 0);
      const lateFeeComponent = allocations.reduce((s, a) => s + a.lateFee, 0);
      const reference = body.reference?.trim() || null;
      const paymentAllocations = allocations.map((a) => ({ instalment: a.id, number: a.number, principal: a.principal, interest: a.interest, lateFee: a.lateFee, interestWaived: a.interestWaived }));
      // payments.receipt -> receipts is a deferred FK, checked at commit.
      const [payment] = await tx
        .insert(payments)
        .values({
          _id: paymentUuid,
          paymentId,
          idempotencyKey: body.idempotencyKey,
          loan: loan._id,
          borrower: loan.borrower,
          amount: body.amount,
          paidAt: now,
          businessDate: businessDateOf(now),
          method: body.method,
          reference,
          remarks: body.remarks,
          type,
          receivedBy: req.user!._id,
          allocations: paymentAllocations,
          principalComponent,
          interestComponent,
          lateFeeComponent,
          previousOutstanding,
          currentOutstanding,
          receipt: receiptUuid,
          receiptNumber,
        })
        .returning();
      const [borrower] = await tx.select({ fullName: borrowers.fullName, borrowerId: borrowers.borrowerId, mobile: borrowers.mobile }).from(borrowers).where(eq(borrowers._id, loan.borrower));
      const [staff] = await tx.select({ name: users.name }).from(users).where(eq(users._id, req.user!._id));
      await tx.insert(receipts).values({
        _id: receiptUuid,
        receiptNumber,
        payment: paymentUuid,
        loan: loan._id,
        borrower: loan.borrower,
        issuedBy: req.user!._id,
        issuedAt: now,
        snapshot: {
          organisationName: settings.organisation.name || 'LoanLedger',
          organisationAddress: settings.organisation.address,
          organisationPhone: settings.organisation.phone,
          borrowerName: borrower?.fullName,
          borrowerCode: borrower?.borrowerId,
          borrowerMobile: borrower?.mobile,
          loanCode: loan.loanId,
          principal: loan.principal,
          frequency: loan.frequency,
          interestType: loan.interestType,
          annualRatePercent: loan.annualRatePercent,
          emiAmount: loan.emiAmount,
          amountReceived: body.amount,
          principalComponent,
          interestComponent,
          lateFeeComponent,
          paymentType: type,
          paymentMethod: body.method,
          transactionReference: reference,
          previousOutstanding,
          currentOutstanding,
          staffName: staff?.name,
          paymentCode: paymentId,
          instalmentsCovered: allocations.filter((a) => a.total > 0).map((a) => a.number),
          paidAt: now,
        },
      });
      await audit(
        req,
        {
          action: 'PAYMENT_COLLECTED',
          entityType: 'Payment',
          entityId: payment._id,
          entityCode: paymentId,
          summary: `${formatINR(body.amount)} ${type} on ${loan.loanId} via ${body.method}; outstanding ${formatINR(previousOutstanding)} -> ${formatINR(currentOutstanding)}; receipt ${receiptNumber}`,
          after: { loan: loan.loanId, amount: body.amount, allocations: paymentAllocations, type },
        },
        tx,
      );
      return { payment, receiptNumber, loan, borrowerName: borrower?.fullName ?? '' };
    });
  } catch (e) {
    // Two submits with the same key raced past the lock (e.g. on different loans): the loser returns the winner's record.
    if (isUniqueViolation(e, 'payments_idempotency_key_key')) {
      const winner = await paymentWithReceipt({ idempotencyKey: body.idempotencyKey });
      if (winner) return { payment: winner, duplicate: true };
    }
    throw e;
  }

  if ('racedPaymentId' in result) {
    return { payment: (await paymentWithReceipt({ id: result.racedPaymentId }))!, duplicate: true };
  }
  const { payment, receiptNumber, loan, borrowerName } = result;
  const msg = { type: 'PAYMENT_RECEIVED' as const, title: 'Payment received', body: `${formatINR(payment.amount)} from ${borrowerName} on ${loan.loanId} (receipt ${receiptNumber})`, data: { paymentId: payment._id, loanId: loan._id } };
  if (loan.assignedStaff && loan.assignedStaff !== req.user!.id) await notify([loan.assignedStaff], msg);
  await notifyAdmins(msg);
  const fresh = await paymentWithReceipt({ id: payment._id });
  return { payment: fresh!, duplicate: false, loanStatus: loan.status, outstanding: loan.outstandingTotal };
}

export async function pendingInstalments(req: Request, loanRef: string) {
  const loan = await loadLoanForUser(req, loanRef);
  const insts = await db
    .select()
    .from(instalments)
    .where(and(eq(instalments.loan, loan._id), eq(instalments.cancelled, false), gt(instalments.remaining, 0)))
    .orderBy(asc(instalments.number));
  const states = insts.map(toState);
  const t = today();
  const due = insts.filter((i) => i.dueDate <= t).reduce((s, i) => s + (i.remaining ?? 0), 0);
  return { loan, instalments: insts, amountDue: due, outstanding: totalOutstanding(states) };
}
