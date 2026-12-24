import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, ilike, inArray, lte, or, SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { payments, borrowers, loans, users, receipts, populate, likeTerm, sumOf, countAll, refId, PAYMENT_METHODS, PAYMENT_TYPES } from '../db/repo';
import { parse, idSchema, pagination, paged, isoDate, rupees } from '../utils/validate';
import { isAdmin } from '../middleware/auth';
import { collectPayment, pendingInstalments } from '../services/paymentService';
import { notFound } from '../utils/errors';

const router = Router();

const collectSchema = z.object({
  loanId: z.string().min(1).max(40),
  amount: rupees.refine((p) => p > 0, 'Amount must be greater than zero'),
  method: z.enum(PAYMENT_METHODS),
  reference: z.string().trim().max(100).optional(),
  remarks: z.string().trim().max(500).optional(),
  idempotencyKey: z.string().min(8).max(100),
  mode: z.enum(['AUTO', 'SETTLEMENT']).default('AUTO'),
  confirmDuplicate: z.boolean().optional(),
});

/** POST /payments - collect a regular, partial, advance or settlement payment. */
router.post('/', async (req, res) => {
  const body = parse(collectSchema, req.body);
  const r = await collectPayment(req, body);
  res.status(r.duplicate ? 200 : 201).json(r);
});

router.get('/due/:loanId', async (req, res) => {
  res.json(await pendingInstalments(req, req.params.loanId));
});

router.get('/', async (req, res) => {
  const q = parse(
    pagination.extend({
      loanId: idSchema.optional(),
      borrowerId: idSchema.optional(),
      staffId: idSchema.optional(),
      method: z.enum(PAYMENT_METHODS).optional(),
      type: z.enum(PAYMENT_TYPES).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      search: z.string().trim().max(100).optional(),
    }),
    req.query,
  );
  const conds: Array<SQL | undefined> = [];
  if (!isAdmin(req)) {
    // staff see payments they received or on loans assigned to them
    const mine = db.select({ id: loans._id }).from(loans).where(eq(loans.assignedStaff, req.user!._id));
    conds.push(or(eq(payments.receivedBy, req.user!._id), inArray(payments.loan, mine)));
  }
  if (q.loanId) conds.push(eq(payments.loan, q.loanId));
  if (q.borrowerId) conds.push(eq(payments.borrower, q.borrowerId));
  if (q.staffId) conds.push(eq(payments.receivedBy, q.staffId));
  if (q.method) conds.push(eq(payments.method, q.method));
  if (q.type) conds.push(eq(payments.type, q.type));
  if (q.from) conds.push(gte(payments.businessDate, q.from));
  if (q.to) conds.push(lte(payments.businessDate, q.to));
  if (q.search) {
    const p = likeTerm(q.search);
    const bIds = db.select({ id: borrowers._id }).from(borrowers).where(or(ilike(borrowers.fullName, p), ilike(borrowers.mobile, p), ilike(borrowers.borrowerId, p)));
    const lIds = db.select({ id: loans._id }).from(loans).where(ilike(loans.loanId, p));
    conds.push(or(ilike(payments.paymentId, p), ilike(payments.receiptNumber, p), ilike(payments.reference, p), inArray(payments.borrower, bIds), inArray(payments.loan, lIds)));
  }
  const where = and(...conds);
  const [items, [agg]] = await Promise.all([
    db.select().from(payments).where(where).orderBy(desc(payments.paidAt)).limit(q.limit).offset((q.page - 1) * q.limit) as Promise<Array<Record<string, unknown>>>,
    db.select({ n: countAll, amount: sumOf(payments.amount) }).from(payments).where(where),
  ]);
  await populate(items, 'borrower', borrowers, ['fullName', 'borrowerId']);
  await populate(items, 'loan', loans, ['loanId']);
  await populate(items, 'receivedBy', users, ['name']);
  res.json({ ...paged(items, agg.n, q.page, q.limit), totalAmount: agg.amount });
});

router.get('/:id', async (req, res) => {
  const rows: Array<Record<string, unknown>> = await db.select().from(payments).where(eq(payments._id, parse(idSchema, req.params.id)));
  const p = rows[0];
  if (!p) throw notFound('Payment');
  await populate(rows, 'borrower', borrowers, ['fullName', 'borrowerId', 'mobile']);
  await populate(rows, 'loan', loans, ['loanId', 'assignedStaff']);
  await populate(rows, 'receivedBy', users, ['name']);
  await populate(rows, 'receipt', receipts, ['receiptNumber', 'payment', 'loan', 'borrower', 'issuedBy', 'issuedAt', 'snapshot', 'createdAt', 'updatedAt']);
  const loanStaff = (p.loan as { assignedStaff?: string } | null)?.assignedStaff;
  // not-found rather than forbidden, so ids of other staff's payments are not confirmed
  if (!isAdmin(req) && refId(p.receivedBy) !== req.user!.id && loanStaff !== req.user!.id) throw notFound('Payment');
  res.json({ payment: p });
});

export default router;
