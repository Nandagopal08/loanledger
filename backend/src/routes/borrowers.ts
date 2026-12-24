import { Router, Request } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, gt, ilike, inArray, lt, ne, notInArray, or, sql, SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { borrowers, loans, payments, instalments, users, nextCode, populate, likeTerm, sumOf, countAll, ID_DOC_TYPES, BorrowerRow } from '../db/repo';
import { parse, idSchema, pagination, paged, isoDate } from '../utils/validate';
import { isAdmin, assertCanAccess } from '../middleware/auth';
import { notFound, badRequest, conflict } from '../utils/errors';
import { audit, diff } from '../services/auditService';
import { today } from '../utils/dates';
import { diffDays } from '../engine';
import { withTransaction } from '../db/transaction';

const router = Router();
const mobile = z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number');
const optional = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === '' ? undefined : v), s.optional());

const borrowerBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  mobile,
  altMobile: optional(mobile),
  email: optional(z.email().max(200)),
  address: optional(z.string().trim().max(500)),
  city: optional(z.string().trim().max(80)),
  state: optional(z.string().trim().max(80)),
  pincode: optional(z.string().trim().regex(/^\d{6}$/, 'PIN code must be 6 digits')),
  idDocument: z
    .object({
      type: z.enum(ID_DOC_TYPES),
      // Clients may send the full number; only the last 4 characters are ever stored.
      number: z.string().trim().min(4).max(30).regex(/^[A-Za-z0-9 ]+$/),
    })
    .optional(),
  registrationDate: optional(isoDate),
  assignedStaff: optional(idSchema),
  notes: optional(z.string().max(2000)),
});

function maskId(doc?: { type: (typeof ID_DOC_TYPES)[number]; number: string }): BorrowerRow['idDocument'] {
  if (!doc) return null;
  const clean = doc.number.replace(/\s/g, '');
  return { docType: doc.type, last4: clean.slice(-4).toUpperCase() };
}

const LIVE = ['ACTIVE', 'OVERDUE'] as const;

router.get('/', async (req, res) => {
  const q = parse(
    pagination.extend({
      search: z.string().trim().max(100).optional(),
      city: z.string().trim().max(80).optional(),
      staffId: idSchema.optional(),
      status: z.enum(['ACTIVE', 'INACTIVE', 'ALL']).default('ACTIVE'),
      hasOverdue: z.enum(['true', 'false']).optional(),
    }),
    req.query,
  );
  const conds: Array<SQL | undefined> = [];
  if (!isAdmin(req)) conds.push(eq(borrowers.assignedStaff, req.user!._id));
  if (q.status !== 'ALL') conds.push(eq(borrowers.active, q.status === 'ACTIVE'));
  if (q.city) conds.push(sql`lower(${borrowers.city}) = lower(${q.city})`);
  if (q.staffId && isAdmin(req)) conds.push(eq(borrowers.assignedStaff, q.staffId));
  if (q.search) {
    const p = likeTerm(q.search);
    conds.push(or(ilike(borrowers.fullName, p), ilike(borrowers.borrowerId, p), ilike(borrowers.mobile, p), ilike(borrowers.altMobile, p), ilike(borrowers.city, p)));
  }
  if (q.hasOverdue === 'true') conds.push(inArray(borrowers._id, db.select({ id: loans.borrower }).from(loans).where(eq(loans.status, 'OVERDUE'))));
  const where = and(...conds);
  const [items, [{ n }]] = await Promise.all([
    db.select().from(borrowers).where(where).orderBy(desc(borrowers.createdAt)).limit(q.limit).offset((q.page - 1) * q.limit) as Promise<Array<BorrowerRow & Record<string, unknown>>>,
    db.select({ n: countAll }).from(borrowers).where(where),
  ]);
  await populate(items, 'assignedStaff', users, ['name', 'employeeCode']);
  const ids = items.map((b) => b._id);
  const sums = ids.length
    ? await db
        .select({ borrower: loans.borrower, outstanding: sumOf(loans.outstandingTotal), overdue: sumOf(loans.overdueAmount), activeLoans: countAll })
        .from(loans)
        .where(and(inArray(loans.borrower, ids), inArray(loans.status, [...LIVE])))
        .groupBy(loans.borrower)
    : [];
  const by = new Map(sums.map((s) => [s.borrower, s]));
  res.json(paged(items.map((b) => ({ ...b, outstanding: by.get(b._id)?.outstanding ?? 0, overdue: by.get(b._id)?.overdue ?? 0, activeLoans: by.get(b._id)?.activeLoans ?? 0 })), n, q.page, q.limit));
});

async function activeStaffExists(id: string): Promise<boolean> {
  const [s] = await db.select({ _id: users._id }).from(users).where(and(eq(users._id, id), eq(users.active, true)));
  return Boolean(s);
}

async function mobileTaken(m: string, exceptId?: string): Promise<boolean> {
  const [b] = await db
    .select({ _id: borrowers._id })
    .from(borrowers)
    .where(and(eq(borrowers.mobile, m), eq(borrowers.active, true), exceptId ? ne(borrowers._id, exceptId) : undefined))
    .limit(1);
  return Boolean(b);
}

router.post('/', async (req, res) => {
  const body = parse(borrowerBody, req.body);
  const assigned = isAdmin(req) ? body.assignedStaff : req.user!.id;
  if (assigned && !(await activeStaffExists(assigned))) throw badRequest('Assigned staff member not found or inactive');
  if (await mobileTaken(body.mobile)) throw conflict('An active borrower with this mobile number already exists');
  const { idDocument, ...rest } = body;
  const [b] = await db
    .insert(borrowers)
    .values({
      ...rest,
      email: rest.email?.toLowerCase(),
      idDocument: maskId(idDocument),
      borrowerId: await nextCode('BRW', 6),
      registrationDate: body.registrationDate ?? today(),
      assignedStaff: assigned ?? null,
      createdBy: req.user!._id,
    })
    .returning();
  await audit(req, { action: 'BORROWER_CREATED', entityType: 'Borrower', entityId: b._id, entityCode: b.borrowerId, summary: b.fullName, after: b });
  res.status(201).json({ borrower: b });
});

async function load(req: Request, id: string) {
  const [b] = await db.select().from(borrowers).where(eq(borrowers._id, parse(idSchema, id)));
  if (!b) throw notFound('Borrower');
  assertCanAccess(req, b.assignedStaff);
  return b;
}

router.get('/:id', async (req, res) => {
  const b: BorrowerRow & Record<string, unknown> = await load(req, req.params.id);
  await populate([b], 'assignedStaff', users, ['name', 'employeeCode', 'phone']);
  const loanList = await db.select().from(loans).where(eq(loans.borrower, b._id)).orderBy(desc(loans.createdAt));
  const pays: Array<Record<string, unknown> & { amount: number }> = await db.select().from(payments).where(eq(payments.borrower, b._id)).orderBy(desc(payments.paidAt)).limit(100);
  await populate(pays, 'loan', loans, ['loanId']);
  await populate(pays, 'receivedBy', users, ['name']);
  const t = today();
  const live = loanList.filter((l) => (LIVE as readonly string[]).includes(l.status));
  const overdue: Array<Record<string, unknown> & { dueDate: string; remaining: number }> = live.length
    ? await db
        .select()
        .from(instalments)
        .where(and(eq(instalments.borrower, b._id), eq(instalments.cancelled, false), gt(instalments.remaining, 0), lt(instalments.dueDate, t), inArray(instalments.loan, live.map((l) => l._id))))
        .orderBy(asc(instalments.dueDate))
    : [];
  await populate(overdue, 'loan', loans, ['loanId']);
  res.json({
    borrower: b,
    loans: loanList,
    payments: pays,
    overdueInstalments: overdue.map((i) => ({ ...i, overdueDays: diffDays(i.dueDate, t) })),
    summary: {
      totalLoans: loanList.length,
      activeLoans: live.length,
      totalBorrowed: loanList.filter((l) => !['PENDING_APPROVAL', 'APPROVED', 'CANCELLED'].includes(l.status)).reduce((a, l) => a + l.principal, 0),
      totalPaid: pays.reduce((a, p) => a + p.amount, 0),
      outstanding: live.reduce((a, l) => a + (l.outstandingTotal ?? 0), 0),
      overdue: overdue.reduce((a, i) => a + (i.remaining ?? 0), 0),
    },
  });
});

router.patch('/:id', async (req, res) => {
  const body = parse(borrowerBody.partial(), req.body);
  const before = await load(req, req.params.id);
  if (body.assignedStaff !== undefined && !isAdmin(req)) throw badRequest('Only an admin can reassign borrowers');
  if (body.mobile && body.mobile !== before.mobile && (await mobileTaken(body.mobile, before._id))) {
    throw conflict('An active borrower with this mobile number already exists');
  }
  if (body.assignedStaff && !(await activeStaffExists(body.assignedStaff))) throw badRequest('Assigned staff member not found or inactive');
  const reassigned = body.assignedStaff !== undefined && body.assignedStaff !== (before.assignedStaff ?? '');
  const { idDocument, ...rest } = body;
  const set: Partial<typeof borrowers.$inferInsert> = { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)), updatedAt: new Date() };
  if (set.email) set.email = set.email.toLowerCase();
  if (idDocument) set.idDocument = maskId(idDocument);
  const b = await withTransaction(async (tx) => {
    const [b] = await tx.update(borrowers).set(set).where(eq(borrowers._id, before._id)).returning();
    if (reassigned) {
      // open loans and their instalments follow the borrower to the new staff member
      const open = await tx.select({ _id: loans._id }).from(loans).where(and(eq(loans.borrower, b._id), notInArray(loans.status, ['COMPLETED', 'CANCELLED'])));
      const ids = open.map((l) => l._id);
      if (ids.length) {
        await tx.update(loans).set({ assignedStaff: b.assignedStaff, updatedAt: new Date() }).where(inArray(loans._id, ids));
        await tx.update(instalments).set({ assignedStaff: b.assignedStaff, updatedAt: new Date() }).where(inArray(instalments.loan, ids));
      }
    }
    await audit(req, { action: 'BORROWER_UPDATED', entityType: 'Borrower', entityId: b._id, entityCode: b.borrowerId, summary: reassigned ? 'Reassigned with open loans' : undefined, ...diff(before as never, b as never) }, tx);
    return b;
  });
  res.json({ borrower: b });
});

/** Soft delete only. Loans and payments stay untouched. */
router.post('/:id/deactivate', async (req, res) => {
  const before = await load(req, req.params.id);
  const [open] = await db
    .select({ _id: loans._id })
    .from(loans)
    .where(and(eq(loans.borrower, before._id), inArray(loans.status, ['ACTIVE', 'OVERDUE', 'APPROVED', 'PENDING_APPROVAL'])))
    .limit(1);
  if (open) throw conflict('Borrower has open loans. Close or cancel them before deactivating.');
  const [b] = await db.update(borrowers).set({ active: false, deactivatedAt: new Date(), updatedAt: new Date() }).where(eq(borrowers._id, before._id)).returning();
  await audit(req, { action: 'BORROWER_DEACTIVATED', entityType: 'Borrower', entityId: b._id, entityCode: b.borrowerId, summary: b.fullName });
  res.json({ borrower: b });
});

router.post('/:id/reactivate', async (req, res) => {
  const before = await load(req, req.params.id);
  if (await mobileTaken(before.mobile, before._id)) throw conflict('Another active borrower now uses this mobile number');
  const [b] = await db.update(borrowers).set({ active: true, deactivatedAt: null, updatedAt: new Date() }).where(eq(borrowers._id, before._id)).returning();
  await audit(req, { action: 'BORROWER_REACTIVATED', entityType: 'Borrower', entityId: b._id, entityCode: b.borrowerId });
  res.json({ borrower: b });
});

export default router;
