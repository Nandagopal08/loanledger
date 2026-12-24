import { Request } from 'express';
import { and, asc, desc, eq, gt, lt, ne, sql } from 'drizzle-orm';
import {
  calculateLoan,
  LoanTermsInput,
  EmiResult,
  instalmentStatus,
  remaining,
  remainingParts,
  overdueDays,
  compareDates,
  lateFeeFor,
  LateFeePolicy,
  Frequency,
  InterestType,
  DurationUnit,
  DayCountConvention,
  formatINR,
} from '../engine';
import { db, Exec, Tx } from '../db/client';
import { loans, instalments, borrowers, users, payments, LoanRow, isUuid, nextCode, toState, populate, changedFields } from '../db/repo';
import { getSettings, calcDefaults, lateFeePolicy } from './settingsService';
import { audit, diff } from './auditService';
import { withTransaction } from '../db/transaction';
import { conflict, forbidden, notFound, unprocessable, badRequest } from '../utils/errors';
import { today } from '../utils/dates';
import { assertCanAccess, isAdmin } from '../middleware/auth';
import { notify, notifyAdmins } from './notificationService';

export interface TermsBody {
  principal: number;
  annualRatePercent: number;
  interestType: InterestType;
  frequency: Frequency;
  duration: number;
  durationUnit: DurationUnit;
  startDate: string;
  firstEmiDate?: string | null;
  processingFee?: number;
  dayCount?: DayCountConvention;
  roundingUnit?: 1 | 100;
}

export async function calculate(body: TermsBody): Promise<EmiResult> {
  const defaults = calcDefaults(await getSettings());
  const input: LoanTermsInput = {
    ...body,
    dayCount: body.dayCount ?? defaults.dayCount,
    roundingUnit: body.roundingUnit ?? defaults.roundingUnit,
  };
  return calculateLoan(input);
}

const TERM_FIELDS = [
  'principal',
  'annualRatePercent',
  'interestType',
  'frequency',
  'duration',
  'durationUnit',
  'startDate',
  'firstEmiDate',
  'processingFee',
  'dayCount',
  'roundingUnit',
] as const;

function termsFromLoan(loan: LoanRow): TermsBody {
  return {
    principal: loan.principal,
    annualRatePercent: loan.annualRatePercent,
    interestType: loan.interestType,
    frequency: loan.frequency,
    duration: loan.duration,
    durationUnit: loan.durationUnit,
    startDate: loan.startDate,
    firstEmiDate: loan.firstEmiDate,
    processingFee: loan.processingFee ?? 0,
    dayCount: loan.dayCount,
    roundingUnit: loan.roundingUnit as 1 | 100,
  };
}

function applyResult(loan: LoanRow, r: EmiResult) {
  loan.numberOfInstalments = r.numberOfInstalments;
  loan.firstEmiDate = r.firstPaymentDate;
  loan.maturityDate = r.maturityDate;
  loan.emiAmount = r.emi;
  loan.totalInterest = r.totalInterest;
  loan.totalRepayment = r.totalRepayment;
  loan.dayCount = r.dayCount;
}

const LOAN_KEYS = [
  'loanId', 'borrower', 'principal', 'annualRatePercent', 'interestType', 'frequency', 'duration', 'durationUnit', 'dayCount',
  'roundingUnit', 'numberOfInstalments', 'processingFee', 'startDate', 'firstEmiDate', 'maturityDate', 'emiAmount',
  'totalInterest', 'totalRepayment', 'assignedStaff', 'remarks', 'status', 'approvedBy', 'approvedAt', 'disbursedAt',
  'disbursementDate', 'closedAt', 'closureType', 'cancelledAt', 'cancelReason', 'scheduleVersion', 'outstandingPrincipal',
  'outstandingTotal', 'totalPaid', 'principalPaid', 'interestPaid', 'lateFeePaid', 'interestWaived', 'overdueAmount',
  'overdueSince', 'lastPaymentAt', 'createdBy',
] as const satisfies ReadonlyArray<keyof LoanRow>;

/** Write the loan's changed columns back (all of them when no `before` is given). */
export async function saveLoan(ex: Exec, loan: LoanRow, before?: LoanRow): Promise<void> {
  const set = before ? changedFields(before, loan, [...LOAN_KEYS]) : Object.fromEntries(LOAN_KEYS.map((k) => [k, loan[k]]));
  if (Object.keys(set).length === 0) return;
  loan.updatedAt = new Date();
  await ex.update(loans).set({ ...set, updatedAt: loan.updatedAt }).where(eq(loans._id, loan._id));
}

/**
 * Find a loan by id or loan code, enforcing staff scoping. With lock=true the
 * row is locked FOR UPDATE until the transaction ends, which serialises every
 * money-changing operation on the same loan.
 */
export async function loadLoanForUser(req: Request, id: string, ex: Exec = db, lock = false): Promise<LoanRow> {
  const where = isUuid(id) ? eq(loans._id, id) : eq(loans.loanId, id);
  const q = ex.select().from(loans).where(where);
  const [loan] = lock ? await q.for('update') : await q;
  if (!loan) throw notFound('Loan');
  assertCanAccess(req, loan.assignedStaff);
  return loan;
}

export async function createLoan(req: Request, body: TermsBody & { borrowerId: string; assignedStaff?: string; remarks?: string }) {
  if (!req.user!.permissions.canCreateLoans) throw forbidden('Your account is not allowed to create loans');
  const [borrower] = await db.select().from(borrowers).where(eq(borrowers._id, body.borrowerId));
  if (!borrower || !borrower.active) throw notFound('Active borrower');
  assertCanAccess(req, borrower.assignedStaff);
  // Staff can only create loans for themselves; admin may assign anyone active.
  const staffId = isAdmin(req) ? body.assignedStaff ?? borrower.assignedStaff ?? undefined : req.user!.id;
  if (staffId) {
    const [staff] = await db.select({ _id: users._id }).from(users).where(and(eq(users._id, staffId), eq(users.active, true)));
    if (!staff) throw badRequest('Assigned staff member not found or inactive');
  }
  const result = await calculate(body);
  const loan = await withTransaction(async (tx) => {
    const loanId = await nextCode('LN', 6, tx, true);
    const [loan] = await tx
      .insert(loans)
      .values({
        loanId,
        borrower: borrower._id,
        principal: body.principal,
        annualRatePercent: body.annualRatePercent,
        interestType: body.interestType,
        frequency: body.frequency,
        duration: body.duration,
        durationUnit: body.durationUnit,
        startDate: body.startDate,
        dayCount: result.dayCount,
        roundingUnit: body.roundingUnit ?? 1,
        processingFee: body.processingFee ?? 0,
        numberOfInstalments: result.numberOfInstalments,
        firstEmiDate: result.firstPaymentDate,
        maturityDate: result.maturityDate,
        emiAmount: result.emi,
        totalInterest: result.totalInterest,
        totalRepayment: result.totalRepayment,
        outstandingPrincipal: body.principal,
        outstandingTotal: result.totalRepayment,
        assignedStaff: staffId ?? null,
        remarks: body.remarks,
        status: 'PENDING_APPROVAL',
        createdBy: req.user!._id,
      })
      .returning();
    await audit(req, { action: 'LOAN_CREATED', entityType: 'Loan', entityId: loan._id, entityCode: loanId, summary: `Loan ${loanId} for ${borrower.fullName}: ${formatINR(loan.principal)}`, after: loan }, tx);
    return loan;
  });
  await notifyAdmins({
    type: 'LOAN_PENDING_APPROVAL',
    title: 'Loan awaiting approval',
    body: `${loan.loanId} for ${borrower.fullName} - ${formatINR(loan.principal)}`,
    data: { loanId: loan._id },
    dedupeKey: `pending:${loan._id}`,
  });
  return loan;
}

/** Terms can be edited only before approval; afterwards use reschedule. */
export async function updateLoan(req: Request, id: string, body: Partial<TermsBody> & { assignedStaff?: string; remarks?: string }) {
  return withTransaction(async (tx) => {
    const loan = await loadLoanForUser(req, id, tx, true);
    const isTerm = (k: string) => (TERM_FIELDS as readonly string[]).includes(k);
    if (loan.status !== 'PENDING_APPROVAL' && Object.keys(body).some(isTerm)) {
      throw conflict('Loan terms cannot be edited after approval. Use the reschedule process instead.');
    }
    const before = { ...loan };
    const terms = { ...termsFromLoan(loan), ...Object.fromEntries(Object.entries(body).filter(([k, v]) => isTerm(k) && v !== undefined)) } as TermsBody;
    if (loan.status === 'PENDING_APPROVAL') {
      if (body.firstEmiDate === undefined && (body.startDate || body.frequency)) terms.firstEmiDate = null;
      const result = await calculate(terms);
      const rec = loan as unknown as Record<string, unknown>;
      for (const f of TERM_FIELDS) if (f !== 'firstEmiDate' && terms[f] !== undefined) rec[f] = terms[f];
      applyResult(loan, result);
      loan.outstandingPrincipal = loan.principal;
      loan.outstandingTotal = result.totalRepayment;
    }
    if (body.remarks !== undefined) loan.remarks = body.remarks;
    if (body.assignedStaff !== undefined) {
      if (!isAdmin(req)) throw forbidden('Only an admin can reassign loans');
      const [staff] = await tx.select({ _id: users._id }).from(users).where(and(eq(users._id, body.assignedStaff), eq(users.active, true)));
      if (!staff) throw badRequest('Assigned staff member not found or inactive');
      loan.assignedStaff = staff._id;
      await tx.update(instalments).set({ assignedStaff: staff._id, updatedAt: new Date() }).where(eq(instalments.loan, loan._id));
    }
    await saveLoan(tx, loan, before);
    const d = diff(before as unknown as Record<string, unknown>, loan as unknown as Record<string, unknown>);
    await audit(req, { action: 'LOAN_UPDATED', entityType: 'Loan', entityId: loan._id, entityCode: loan.loanId, summary: `Edited ${Object.keys(d.after).join(', ')}`, ...d }, tx);
    return loan;
  });
}

async function writeSchedule(tx: Tx, loan: LoanRow, r: EmiResult, version: number, numberOffset: number) {
  if (r.schedule.length === 0) return;
  await tx.insert(instalments).values(
    r.schedule.map((s) => ({
      loan: loan._id,
      borrower: loan.borrower,
      assignedStaff: loan.assignedStaff,
      scheduleVersion: version,
      number: s.number + numberOffset,
      dueDate: s.dueDate,
      openingBalance: s.openingBalance,
      principalDue: s.principal,
      interestDue: s.interest,
      emiAmount: s.emi,
      remaining: s.emi,
      status: 'PENDING' as const,
    })),
  );
}

export async function approveLoan(req: Request, id: string) {
  const loan = await withTransaction(async (tx) => {
    const loan = await loadLoanForUser(req, id, tx, true);
    if (loan.status !== 'PENDING_APPROVAL') throw conflict(`Loan is ${loan.status}, not pending approval`);
    const before = { ...loan };
    const result = await calculate(termsFromLoan(loan));
    applyResult(loan, result);
    loan.status = 'APPROVED';
    loan.approvedBy = req.user!._id;
    loan.approvedAt = new Date();
    loan.scheduleVersion = 1;
    await writeSchedule(tx, loan, result, 1, 0);
    await saveLoan(tx, loan, before);
    await recomputeLoan(loan, tx);
    await audit(req, { action: 'LOAN_APPROVED', entityType: 'Loan', entityId: loan._id, entityCode: loan.loanId, summary: `Approved; ${result.numberOfInstalments} instalments generated` }, tx);
    return loan;
  });
  if (loan.assignedStaff) {
    await notify([loan.assignedStaff], {
      type: 'LOAN_APPROVED',
      title: 'Loan approved',
      body: `${loan.loanId} approved: EMI ${formatINR(loan.emiAmount)}`,
      data: { loanId: loan._id },
      dedupeKey: `approved:${loan._id}`,
    });
  }
  return loan;
}

export async function disburseLoan(req: Request, id: string, disbursementDate?: string) {
  return withTransaction(async (tx) => {
    const loan = await loadLoanForUser(req, id, tx, true);
    if (loan.status !== 'APPROVED') throw conflict('Only an approved loan can be disbursed');
    const before = { ...loan };
    const date = disbursementDate ?? today();
    const [first] = await tx
      .select({ dueDate: instalments.dueDate })
      .from(instalments)
      .where(and(eq(instalments.loan, loan._id), eq(instalments.cancelled, false)))
      .orderBy(asc(instalments.number))
      .limit(1);
    if (first && compareDates(date, first.dueDate) >= 0) {
      throw unprocessable('Disbursement date must be before the first EMI due date');
    }
    loan.disbursementDate = date;
    loan.disbursedAt = new Date();
    loan.status = 'ACTIVE';
    await saveLoan(tx, loan, before);
    await recomputeLoan(loan, tx);
    await audit(req, { action: 'LOAN_DISBURSED', entityType: 'Loan', entityId: loan._id, entityCode: loan.loanId, summary: `Disbursed ${formatINR(loan.principal - (loan.processingFee ?? 0))} net on ${date}` }, tx);
    return loan;
  });
}

export async function cancelLoan(req: Request, id: string, reason: string) {
  return withTransaction(async (tx) => {
    const loan = await loadLoanForUser(req, id, tx, true);
    if (!['PENDING_APPROVAL', 'APPROVED'].includes(loan.status)) {
      throw conflict('Only loans that have not been disbursed can be cancelled');
    }
    const [paid] = await tx.select({ _id: payments._id }).from(payments).where(eq(payments.loan, loan._id)).limit(1);
    if (paid) throw conflict('A loan with payments cannot be cancelled');
    const before = { ...loan };
    await tx.update(instalments).set({ cancelled: true, status: 'CANCELLED', cancelledReason: 'Loan cancelled', updatedAt: new Date() }).where(eq(instalments.loan, loan._id));
    loan.status = 'CANCELLED';
    loan.cancelledAt = new Date();
    loan.cancelReason = reason;
    loan.outstandingPrincipal = 0;
    loan.outstandingTotal = 0;
    await saveLoan(tx, loan, before);
    await audit(req, { action: 'LOAN_CANCELLED', entityType: 'Loan', entityId: loan._id, entityCode: loan.loanId, summary: reason }, tx);
    return loan;
  });
}

const INSTALMENT_DERIVED = ['lateFeeDue', 'status', 'remaining', 'amountPaid'] as const;

/**
 * Re-derive every running balance and status on the loan from its instalments.
 * The instalments are the single source of truth; this keeps loan totals consistent.
 * Call inside the transaction that changed the instalments.
 */
export async function recomputeLoan(loan: LoanRow, ex: Exec = db, asOf = today(), policy?: LateFeePolicy) {
  const before = { ...loan };
  const all = await ex.select().from(instalments).where(eq(instalments.loan, loan._id)).orderBy(asc(instalments.number), asc(instalments.scheduleVersion));
  const insts = all.filter((i) => !i.cancelled);
  let outstandingPrincipal = 0;
  let outstandingTotal = 0;
  let principalPaid = 0;
  let interestPaid = 0;
  let lateFeePaid = 0;
  let interestWaived = 0;
  let overdueAmount = 0;
  let overdueSince: string | null = null;
  const live = ['ACTIVE', 'OVERDUE'].includes(loan.status);
  for (const inst of insts) {
    const prev = { lateFeeDue: inst.lateFeeDue, status: inst.status, remaining: inst.remaining, amountPaid: inst.amountPaid };
    if (policy && live) inst.lateFeeDue = lateFeeFor(toState(inst), asOf, policy);
    const st = toState(inst);
    inst.status = live || loan.status === 'COMPLETED' ? instalmentStatus(st, asOf) : remaining(st) === 0 ? 'PAID' : 'PENDING';
    inst.remaining = remaining(st);
    inst.amountPaid = st.principalPaid + st.interestPaid + st.lateFeePaid;
    const set = changedFields(prev, inst, [...INSTALMENT_DERIVED]);
    if (Object.keys(set).length) {
      inst.updatedAt = new Date();
      await ex.update(instalments).set({ ...set, updatedAt: inst.updatedAt }).where(eq(instalments._id, inst._id));
    }
    outstandingPrincipal += remainingParts(st).principal;
    outstandingTotal += inst.remaining;
    principalPaid += st.principalPaid;
    interestPaid += st.interestPaid;
    lateFeePaid += st.lateFeePaid;
    interestWaived += st.interestWaived;
    if (live && overdueDays(st, asOf) > 0) {
      overdueAmount += inst.remaining;
      if (!overdueSince) overdueSince = inst.dueDate;
    }
  }
  // Money paid on instalments later superseded by a reschedule still counts as paid.
  for (const c of all.filter((i) => i.cancelled)) {
    principalPaid += c.principalPaid ?? 0;
    interestPaid += c.interestPaid ?? 0;
    lateFeePaid += c.lateFeePaid ?? 0;
  }
  loan.outstandingPrincipal = outstandingPrincipal;
  loan.outstandingTotal = outstandingTotal;
  loan.principalPaid = principalPaid;
  loan.interestPaid = interestPaid;
  loan.lateFeePaid = lateFeePaid;
  loan.interestWaived = interestWaived;
  loan.totalPaid = principalPaid + interestPaid + lateFeePaid;
  loan.overdueAmount = overdueAmount;
  loan.overdueSince = overdueSince;
  if (live) {
    if (outstandingTotal === 0 && insts.length > 0) {
      loan.status = 'COMPLETED';
      loan.closedAt = loan.closedAt ?? new Date();
      loan.closureType = loan.closureType ?? (interestWaived > 0 ? 'EARLY_SETTLEMENT' : 'REGULAR');
    } else {
      loan.status = overdueAmount > 0 ? 'OVERDUE' : 'ACTIVE';
    }
  }
  await saveLoan(ex, loan, before);
  return { loan, instalments: insts };
}

export async function closeLoan(req: Request, id: string) {
  return withTransaction(async (tx) => {
    const loan = await loadLoanForUser(req, id, tx, true);
    if (!['ACTIVE', 'OVERDUE'].includes(loan.status)) throw conflict(`Loan is ${loan.status}`);
    await recomputeLoan(loan, tx);
    if (loan.outstandingTotal > 0) {
      throw conflict(`Loan still has ${formatINR(loan.outstandingTotal)} outstanding. Record a full settlement payment to close it.`);
    }
    await audit(req, { action: 'LOAN_CLOSED', entityType: 'Loan', entityId: loan._id, entityCode: loan.loanId, summary: 'Closed' }, tx);
    return loan;
  });
}

export interface RescheduleBody {
  effectiveDate?: string;
  annualRatePercent?: number;
  interestType?: InterestType;
  frequency?: Frequency;
  duration: number;
  durationUnit: DurationUnit;
  firstEmiDate?: string | null;
  dayCount?: DayCountConvention;
  reason: string;
}

/**
 * Documented rescheduling: instalments due on or before the effective date are
 * kept unchanged (still owed). Every later instalment is marked CANCELLED
 * (superseded, never deleted) and its unpaid principal becomes the principal of
 * a new schedule version starting on the effective date.
 */
export async function rescheduleLoan(req: Request, id: string, body: RescheduleBody) {
  return withTransaction(async (tx) => {
    const loan = await loadLoanForUser(req, id, tx, true);
    if (!['ACTIVE', 'OVERDUE'].includes(loan.status)) throw conflict('Only an active loan can be rescheduled');
    const loanBefore = { ...loan };
    const effective = body.effectiveDate ?? today();
    const insts = await tx
      .select()
      .from(instalments)
      .where(and(eq(instalments.loan, loan._id), eq(instalments.cancelled, false)))
      .orderBy(asc(instalments.number));
    const kept = insts.filter((i) => compareDates(i.dueDate, effective) <= 0);
    const future = insts.filter((i) => compareDates(i.dueDate, effective) > 0);
    if (future.length === 0) throw conflict('No future instalments to reschedule');
    if (future.some((i) => (i.interestPaid ?? 0) > 0 || (i.lateFeePaid ?? 0) > 0)) {
      throw conflict('A future instalment has interest paid in advance; record a settlement or wait until it falls due');
    }
    const newPrincipal = future.reduce((a, i) => a + remainingParts(toState(i)).principal, 0);
    if (newPrincipal <= 0) throw conflict('No principal left to reschedule');
    const terms: TermsBody = {
      principal: newPrincipal,
      annualRatePercent: body.annualRatePercent ?? loan.annualRatePercent,
      interestType: body.interestType ?? loan.interestType,
      frequency: body.frequency ?? loan.frequency,
      duration: body.duration,
      durationUnit: body.durationUnit,
      startDate: effective,
      firstEmiDate: body.firstEmiDate ?? null,
      dayCount: body.dayCount ?? loan.dayCount,
      roundingUnit: loan.roundingUnit as 1 | 100,
    };
    const result = await calculate(terms);
    const before = { scheduleVersion: loan.scheduleVersion, annualRatePercent: loan.annualRatePercent, interestType: loan.interestType, frequency: loan.frequency, emiAmount: loan.emiAmount, maturityDate: loan.maturityDate, futureInstalments: future.length };
    const version = loan.scheduleVersion + 1;
    // Principal already paid on a superseded instalment stays recorded there; only unpaid principal moves.
    for (const i of future) {
      await tx
        .update(instalments)
        .set({ cancelled: true, status: 'CANCELLED', cancelledReason: `Superseded by reschedule v${version}`, updatedAt: new Date() })
        .where(eq(instalments._id, i._id));
    }
    const offset = kept.length ? kept[kept.length - 1].number : 0;
    await writeSchedule(tx, loan, result, version, offset);
    loan.scheduleVersion = version;
    loan.annualRatePercent = terms.annualRatePercent;
    loan.interestType = terms.interestType;
    loan.frequency = terms.frequency;
    loan.dayCount = result.dayCount;
    loan.emiAmount = result.emi;
    loan.maturityDate = result.maturityDate;
    loan.numberOfInstalments = kept.length + result.numberOfInstalments;
    loan.totalInterest = kept.reduce((a, i) => a + i.interestDue, 0) + result.totalInterest;
    loan.totalRepayment = loan.principal + loan.totalInterest;
    await saveLoan(tx, loan, loanBefore);
    await recomputeLoan(loan, tx);
    await audit(
      req,
      {
        action: 'LOAN_RESCHEDULED',
        entityType: 'Loan',
        entityId: loan._id,
        entityCode: loan.loanId,
        summary: `Rescheduled ${formatINR(newPrincipal)} from ${effective} into ${result.numberOfInstalments} instalments. Reason: ${body.reason}`,
        before,
        after: { scheduleVersion: version, annualRatePercent: terms.annualRatePercent, interestType: terms.interestType, frequency: terms.frequency, emiAmount: result.emi, maturityDate: result.maturityDate, newInstalments: result.numberOfInstalments, reschedulePrincipal: newPrincipal },
      },
      tx,
    );
    return loan;
  });
}

/** Mark overdue instalments, apply late fees (only if enabled) and refresh loan statuses. */
export async function refreshOverdue(asOf = today()) {
  const settings = await getSettings();
  const policy = lateFeePolicy(settings);
  const staleCond = policy.enabled ? sql`true` : ne(instalments.status, 'OVERDUE');
  const stale = await db
    .selectDistinct({ loan: instalments.loan })
    .from(instalments)
    .where(and(eq(instalments.cancelled, false), gt(instalments.remaining, 0), lt(instalments.dueDate, asOf), staleCond));
  let updated = 0;
  for (const { loan: loanId } of stale) {
    await withTransaction(async (tx) => {
      const [loan] = await tx.select().from(loans).where(eq(loans._id, loanId)).for('update');
      if (!loan || !['ACTIVE', 'OVERDUE'].includes(loan.status)) return;
      const beforeOverdue = loan.overdueAmount;
      await recomputeLoan(loan, tx, asOf, policy);
      if (policy.enabled && loan.overdueAmount !== beforeOverdue) {
        await audit(null, { action: 'LATE_FEE_ASSESSED', entityType: 'Loan', entityId: loan._id, entityCode: loan.loanId, summary: `Overdue amount now ${formatINR(loan.overdueAmount)} (late fee policy ${policy.type})` }, tx);
      }
      updated++;
    });
  }
  return { loansChecked: stale.length, updated };
}

export async function loanDetail(req: Request, id: string) {
  const loan = (await loadLoanForUser(req, id)) as LoanRow & Record<string, unknown>;
  const one = [loan];
  await populate(one, 'borrower', borrowers, ['borrowerId', 'fullName', 'mobile', 'city', 'assignedStaff']);
  await populate(one, 'assignedStaff', users, ['name', 'employeeCode']);
  await populate(one, 'approvedBy', users, ['name']);
  await populate(one, 'createdBy', users, ['name']);
  const insts = await db.select().from(instalments).where(eq(instalments.loan, loan._id)).orderBy(asc(instalments.scheduleVersion), asc(instalments.number));
  const pays: Array<Record<string, unknown>> = await db.select().from(payments).where(eq(payments.loan, loan._id)).orderBy(desc(payments.paidAt));
  await populate(pays, 'receivedBy', users, ['name']);
  return { loan, instalments: insts, payments: pays };
}
