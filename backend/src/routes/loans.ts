import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, ilike, inArray, or, SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { loans as loansT, borrowers, users, auditLogs, populate, likeTerm, countAll, LOAN_STATUSES } from '../db/repo';
import { parse, idSchema, pagination, paged, isoDate, rupees } from '../utils/validate';
import { requireAdmin, isAdmin } from '../middleware/auth';
import { FREQUENCIES, INTEREST_TYPES, DURATION_UNITS, DAY_COUNT_CONVENTIONS } from '../engine';
import * as loans from '../services/loanService';
import { quoteSettlement } from '../services/paymentService';
import { statementPdf } from '../services/pdfService';
import { getSettings } from '../services/settingsService';

const router = Router();

export const termsSchema = z.object({
  principal: rupees.refine((p) => p > 0, 'Principal must be greater than zero'),
  annualRatePercent: z.coerce.number().min(0).max(200),
  interestType: z.enum(INTEREST_TYPES),
  frequency: z.enum(FREQUENCIES),
  duration: z.coerce.number().int().min(1).max(3660),
  durationUnit: z.enum(DURATION_UNITS),
  startDate: isoDate,
  firstEmiDate: z.preprocess((v) => (v === '' ? null : v), isoDate.nullable().optional()),
  processingFee: rupees.optional(),
  dayCount: z.enum(DAY_COUNT_CONVENTIONS).optional(),
  roundingUnit: z.union([z.literal(1), z.literal(100)]).optional(),
});

/** POST /loans/calculate - EMI and full schedule, without saving anything. */
router.post('/calculate', async (req, res) => {
  const body = parse(termsSchema, req.body);
  res.json(await loans.calculate(body));
});

router.get('/', async (req, res) => {
  const q = parse(
    pagination.extend({
      search: z.string().trim().max(100).optional(),
      status: z.enum([...LOAN_STATUSES, 'LIVE']).optional(),
      frequency: z.enum(FREQUENCIES).optional(),
      borrowerId: idSchema.optional(),
      staffId: idSchema.optional(),
    }),
    req.query,
  );
  const conds: Array<SQL | undefined> = [];
  if (!isAdmin(req)) conds.push(eq(loansT.assignedStaff, req.user!._id));
  if (q.status) conds.push(q.status === 'LIVE' ? inArray(loansT.status, ['ACTIVE', 'OVERDUE']) : eq(loansT.status, q.status));
  if (q.frequency) conds.push(eq(loansT.frequency, q.frequency));
  if (q.borrowerId) conds.push(eq(loansT.borrower, q.borrowerId));
  if (q.staffId && isAdmin(req)) conds.push(eq(loansT.assignedStaff, q.staffId));
  if (q.search) {
    const p = likeTerm(q.search);
    const matching = db.select({ id: borrowers._id }).from(borrowers).where(or(ilike(borrowers.fullName, p), ilike(borrowers.mobile, p), ilike(borrowers.borrowerId, p)));
    conds.push(or(ilike(loansT.loanId, p), inArray(loansT.borrower, matching)));
  }
  const where = and(...conds);
  const [items, [{ n }]] = await Promise.all([
    db.select().from(loansT).where(where).orderBy(desc(loansT.createdAt)).limit(q.limit).offset((q.page - 1) * q.limit) as Promise<Array<Record<string, unknown>>>,
    db.select({ n: countAll }).from(loansT).where(where),
  ]);
  await populate(items, 'borrower', borrowers, ['fullName', 'borrowerId', 'mobile']);
  await populate(items, 'assignedStaff', users, ['name']);
  res.json(paged(items, n, q.page, q.limit));
});

const createSchema = termsSchema.extend({ borrowerId: idSchema, assignedStaff: idSchema.optional(), remarks: z.string().max(2000).optional() });

router.post('/', async (req, res) => {
  const body = parse(createSchema, req.body);
  const loan = await loans.createLoan(req, body);
  res.status(201).json({ loan });
});

router.get('/:id', async (req, res) => {
  res.json(await loans.loanDetail(req, String(req.params.id)));
});

router.patch('/:id', async (req, res) => {
  const body = parse(termsSchema.partial().extend({ assignedStaff: idSchema.optional(), remarks: z.string().max(2000).optional() }), req.body);
  const loan = await loans.updateLoan(req, String(req.params.id), body);
  res.json({ loan });
});

router.get('/:id/history', async (req, res) => {
  const loan = await loans.loadLoanForUser(req, String(req.params.id));
  const items = await db.select().from(auditLogs).where(and(eq(auditLogs.entityType, 'Loan'), eq(auditLogs.entityId, loan._id))).orderBy(desc(auditLogs.createdAt));
  res.json({ items });
});

router.post('/:id/approve', requireAdmin, async (req, res) => {
  res.json({ loan: await loans.approveLoan(req, String(req.params.id)) });
});

router.post('/:id/disburse', requireAdmin, async (req, res) => {
  const body = parse(z.object({ disbursementDate: isoDate.optional() }), req.body ?? {});
  res.json({ loan: await loans.disburseLoan(req, String(req.params.id), body.disbursementDate) });
});

router.post('/:id/cancel', requireAdmin, async (req, res) => {
  const body = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  res.json({ loan: await loans.cancelLoan(req, String(req.params.id), body.reason) });
});

router.post('/:id/close', requireAdmin, async (req, res) => {
  res.json({ loan: await loans.closeLoan(req, String(req.params.id)) });
});

router.get('/:id/settlement-quote', async (req, res) => {
  res.json(await quoteSettlement(req, String(req.params.id)));
});

router.post('/:id/reschedule', requireAdmin, async (req, res) => {
  const body = parse(
    z.object({
      effectiveDate: isoDate.optional(),
      annualRatePercent: z.coerce.number().min(0).max(200).optional(),
      interestType: z.enum(INTEREST_TYPES).optional(),
      frequency: z.enum(FREQUENCIES).optional(),
      duration: z.coerce.number().int().min(1).max(3660),
      durationUnit: z.enum(DURATION_UNITS),
      firstEmiDate: isoDate.nullable().optional(),
      dayCount: z.enum(DAY_COUNT_CONVENTIONS).optional(),
      reason: z.string().trim().min(3).max(500),
    }),
    req.body,
  );
  res.json({ loan: await loans.rescheduleLoan(req, String(req.params.id), body) });
});

/** GET /loans/:id/schedule - instalments of the current schedule version. */
router.get('/:id/schedule', async (req, res) => {
  const { loan, instalments } = await loans.loanDetail(req, String(req.params.id));
  res.json({ loanId: loan.loanId, scheduleVersion: loan.scheduleVersion, instalments: instalments.filter((i) => !i.cancelled) });
});

router.get('/:id/statement.pdf', async (req, res) => {
  const { loan, instalments, payments } = await loans.loanDetail(req, String(req.params.id));
  const settings = await getSettings();
  const pdf = await statementPdf(settings.organisation, loan as never, loan.borrower as never, instalments.filter((i) => !i.cancelled) as never, payments as never);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="statement-${loan.loanId}.pdf"`);
  res.send(pdf);
});

export default router;
