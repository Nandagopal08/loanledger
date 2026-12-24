import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { and, asc, desc, eq, ilike, inArray, notInArray, or, SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { users, borrowers, loans, instalments, auditLogs, nextCode, publicUserColumns, likeTerm, countAll } from '../db/repo';
import { withTransaction } from '../db/transaction';
import { env } from '../config/env';
import { parse, idSchema, pagination, paged } from '../utils/validate';
import { requireAdmin } from '../middleware/auth';
import { notFound, badRequest, conflict } from '../utils/errors';
import { audit, diff } from '../services/auditService';
import { staffPerformance } from '../services/dashboardService';
import { passwordSchema, revokeSessions } from './auth';

const router = Router();

router.get('/performance', async (req, res) => {
  const q = parse(z.object({ staffId: idSchema.optional() }), req.query);
  res.json({ items: await staffPerformance(req, q.staffId) });
});

router.use(requireAdmin);

router.get('/', async (req, res) => {
  const q = parse(pagination.extend({ search: z.string().max(100).optional(), active: z.enum(['true', 'false']).optional(), role: z.enum(['ADMIN', 'STAFF']).optional() }), req.query);
  const conds: Array<SQL | undefined> = [];
  if (q.role) conds.push(eq(users.role, q.role));
  if (q.active) conds.push(eq(users.active, q.active === 'true'));
  if (q.search) {
    const p = likeTerm(q.search);
    conds.push(or(ilike(users.name, p), ilike(users.email, p), ilike(users.employeeCode, p), ilike(users.phone, p)));
  }
  const where = and(...conds);
  const [items, [{ n }]] = await Promise.all([
    db.select(publicUserColumns).from(users).where(where).orderBy(asc(users.role), asc(users.name)).limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ n: countAll }).from(users).where(where),
  ]);
  res.json(paged(items, n, q.page, q.limit));
});

const staffBody = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().max(200),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number').optional(),
  role: z.enum(['ADMIN', 'STAFF']).default('STAFF'),
  canCreateLoans: z.boolean().default(false),
});

router.post('/', async (req, res) => {
  const body = parse(staffBody.extend({ password: passwordSchema }), req.body);
  const passwordHash = await bcrypt.hash(body.password, env.bcryptRounds);
  const [user] = await db
    .insert(users)
    .values({
      employeeCode: await nextCode(body.role === 'ADMIN' ? 'ADM' : 'STF', 4),
      name: body.name,
      email: body.email.toLowerCase(),
      phone: body.phone,
      role: body.role,
      permissions: { canCreateLoans: body.role === 'ADMIN' || body.canCreateLoans },
      passwordHash,
      mustChangePassword: true,
      createdBy: req.user!._id,
    })
    .returning(publicUserColumns);
  await audit(req, { action: 'STAFF_CREATED', entityType: 'User', entityId: user._id, entityCode: user.employeeCode, summary: `${user.name} (${user.role})`, after: user });
  res.status(201).json({ user });
});

async function loadUser(id: string) {
  const [user] = await db.select(publicUserColumns).from(users).where(eq(users._id, parse(idSchema, id)));
  if (!user) throw notFound('Staff member');
  return user;
}

router.get('/:id', async (req, res) => {
  const user = await loadUser(req.params.id);
  const activity = await db.select().from(auditLogs).where(eq(auditLogs.actor, user._id)).orderBy(desc(auditLogs.createdAt)).limit(50);
  const perf = user.role === 'STAFF' ? (await staffPerformance(req, user._id))[0] ?? null : null;
  res.json({ user, performance: perf, activity });
});

router.patch('/:id', async (req, res) => {
  const body = parse(staffBody.partial().extend({ active: z.boolean().optional() }), req.body);
  const before = await loadUser(req.params.id);
  if (before._id === req.user!.id && (body.active === false || body.role === 'STAFF')) throw badRequest('You cannot deactivate or demote your own account');
  const set: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
  if (body.name) set.name = body.name;
  if (body.email) set.email = body.email.toLowerCase();
  if (body.phone !== undefined) set.phone = body.phone;
  if (body.role) set.role = body.role;
  if (body.canCreateLoans !== undefined) set.permissions = { canCreateLoans: body.canCreateLoans };
  const deactivating = body.active === false && before.active;
  if (body.active !== undefined && body.active !== before.active) {
    set.active = body.active;
    set.deactivatedAt = body.active ? null : new Date();
  }
  const [user] = await db.update(users).set(set).where(eq(users._id, before._id)).returning(publicUserColumns);
  if (deactivating) await revokeSessions(user._id);
  await audit(req, { action: deactivating ? 'STAFF_DEACTIVATED' : 'STAFF_UPDATED', entityType: 'User', entityId: user._id, entityCode: user.employeeCode, ...diff(before as never, user as never) });
  res.json({ user });
});

router.post('/:id/reset-password', async (req, res) => {
  const body = parse(z.object({ newPassword: passwordSchema }), req.body);
  const user = await loadUser(req.params.id);
  await db
    .update(users)
    .set({ passwordHash: await bcrypt.hash(body.newPassword, env.bcryptRounds), mustChangePassword: true, updatedAt: new Date() })
    .where(eq(users._id, user._id));
  const ended = await revokeSessions(user._id);
  await audit(req, { action: 'PASSWORD_RESET', entityType: 'User', entityId: user._id, entityCode: user.employeeCode, summary: `Password reset by admin; ${ended} sessions ended` });
  res.json({ ok: true, mustChangePassword: true });
});

/** Reassign borrowers (and optionally their open loans) to a staff member. */
router.post('/:id/assign', async (req, res) => {
  const body = parse(z.object({ borrowerIds: z.array(idSchema).default([]), loanIds: z.array(idSchema).default([]), includeLoans: z.boolean().default(true) }), req.body);
  const [staff] = await db.select(publicUserColumns).from(users).where(and(eq(users._id, parse(idSchema, req.params.id)), eq(users.active, true)));
  if (!staff) throw notFound('Active staff member');
  if (!body.borrowerIds.length && !body.loanIds.length) throw conflict('Nothing to assign');
  const out = await withTransaction(async (tx) => {
    const now = new Date();
    const b = body.borrowerIds.length
      ? await tx.update(borrowers).set({ assignedStaff: staff._id, updatedAt: now }).where(inArray(borrowers._id, body.borrowerIds)).returning({ _id: borrowers._id })
      : [];
    let loanIds = body.loanIds;
    if (body.includeLoans && body.borrowerIds.length) {
      const extra = await tx
        .select({ _id: loans._id })
        .from(loans)
        .where(and(inArray(loans.borrower, body.borrowerIds), notInArray(loans.status, ['COMPLETED', 'CANCELLED'])));
      loanIds = [...new Set([...loanIds, ...extra.map((e) => e._id)])];
    }
    const l = loanIds.length ? await tx.update(loans).set({ assignedStaff: staff._id, updatedAt: now }).where(inArray(loans._id, loanIds)).returning({ _id: loans._id }) : [];
    if (loanIds.length) await tx.update(instalments).set({ assignedStaff: staff._id, updatedAt: now }).where(inArray(instalments.loan, loanIds));
    await audit(req, { action: 'ASSIGNMENT_CHANGED', entityType: 'User', entityId: staff._id, entityCode: staff.employeeCode, summary: `Assigned ${b.length} borrowers and ${l.length} loans to ${staff.name}` }, tx);
    return { borrowers: b.length, loans: l.length };
  });
  res.json(out);
});

export default router;
