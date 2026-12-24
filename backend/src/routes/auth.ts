import { Router, Request } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { users, sessions, nextCode, publicUserColumns, countAll } from '../db/repo';
import { withTransaction } from '../db/transaction';
import { env } from '../config/env';
import { parse } from '../utils/validate';
import { requireAuth } from '../middleware/auth';
import { unauthorized, forbidden, badRequest } from '../utils/errors';
import { audit } from '../services/auditService';
import { getSettings } from '../services/settingsService';

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a number');

const router = Router();

function parseExpiry(s: string): number {
  const m = /^(\d+)([smhd])$/.exec(s);
  if (!m) return 12 * 3600;
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as 's' | 'm' | 'h' | 'd'];
}

export async function issueToken(req: Request, userId: string, role: string) {
  const jti = crypto.randomUUID();
  const ttl = parseExpiry(env.jwtExpiresIn);
  const expiresAt = new Date(Date.now() + ttl * 1000);
  await db.insert(sessions).values({ user: userId, jti, expiresAt, userAgent: req.get('user-agent')?.slice(0, 200), ip: req.ip });
  const token = jwt.sign({ sub: userId, jti, role }, env.jwtSecret, { algorithm: 'HS256', expiresIn: ttl, issuer: 'loanledger' });
  return { token, expiresAt };
}

async function userCount(): Promise<number> {
  const [{ n }] = await db.select({ n: countAll }).from(users);
  return n;
}

async function revokeSessions(userId: string, exceptSessionId?: string): Promise<number> {
  const r = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.user, userId), isNull(sessions.revokedAt), exceptSessionId ? ne(sessions._id, exceptSessionId) : undefined))
    .returning({ _id: sessions._id });
  return r.length;
}

/**
 * POST /auth/register
 * - When no users exist, creates the first ADMIN (bootstrap) without auth.
 * - Afterwards only an authenticated admin may register users (use /staff for full options).
 */
router.post(
  '/register',
  async (req, res, next) => {
    if ((await userCount()) > 0) return requireAuth(req, res, next);
    next();
  },
  async (req, res) => {
    const body = parse(
      z.object({ name: z.string().trim().min(2).max(120), email: z.email().max(200), phone: z.string().trim().max(20).optional(), password: passwordSchema }),
      req.body,
    );
    const settings = await getSettings();
    const passwordHash = await bcrypt.hash(body.password, env.bcryptRounds);
    const { user, first } = await withTransaction(async (tx) => {
      // serialise bootstrap so two simultaneous first registrations cannot both become admin
      await tx.execute(sql`select pg_advisory_xact_lock(724118002)`);
      const [{ n }] = await tx.select({ n: countAll }).from(users);
      const first = n === 0;
      if (!first && req.user?.role !== 'ADMIN') throw forbidden('Only an admin can register users');
      const role = first ? 'ADMIN' : 'STAFF';
      const [user] = await tx
        .insert(users)
        .values({
          employeeCode: await nextCode(role === 'ADMIN' ? 'ADM' : 'STF', 4, tx),
          name: body.name,
          email: body.email.toLowerCase(),
          phone: body.phone,
          passwordHash,
          role,
          permissions: { canCreateLoans: role === 'ADMIN' || Boolean(settings.loans.staffCanCreateByDefault) },
          createdBy: req.user?._id,
        })
        .returning(publicUserColumns);
      return { user, first };
    });
    await audit(req, { action: first ? 'ADMIN_BOOTSTRAPPED' : 'USER_REGISTERED', entityType: 'User', entityId: user._id, entityCode: user.employeeCode, summary: `${user.name} (${user.role})` });
    res.status(201).json({ user });
  },
);

router.post('/login', async (req, res) => {
  const body = parse(z.object({ email: z.string().trim().toLowerCase().min(3).max(200), password: z.string().min(1).max(128) }), req.body);
  const [user] = await db.select().from(users).where(eq(users.email, body.email));
  // Same message and similar timing whether the email exists or not.
  const ok = await bcrypt.compare(body.password, user?.passwordHash ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva');
  if (!user || !ok) throw unauthorized('Invalid email or password');
  if (!user.active) throw unauthorized('This account has been deactivated. Contact your administrator.');
  const { token, expiresAt } = await issueToken(req, user._id, user.role);
  const [fresh] = await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users._id, user._id)).returning(publicUserColumns);
  req.user = { id: user._id, _id: user._id, name: user.name, email: user.email, role: user.role, permissions: { canCreateLoans: true }, sessionId: '' };
  await audit(req, { action: 'LOGIN', entityType: 'User', entityId: user._id, entityCode: user.employeeCode });
  res.json({ token, expiresAt, user: fresh });
});

router.post('/logout', requireAuth, async (req, res) => {
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions._id, req.user!.sessionId));
  const pushToken = typeof req.body?.pushToken === 'string' ? req.body.pushToken : undefined;
  if (pushToken) await db.update(users).set({ pushTokens: sql`array_remove(${users.pushTokens}, ${pushToken})` }).where(eq(users._id, req.user!._id));
  await audit(req, { action: 'LOGOUT', entityType: 'User', entityId: req.user!.id });
  res.json({ ok: true });
});

router.post('/logout-all', requireAuth, async (req, res) => {
  res.json({ ok: true, revoked: await revokeSessions(req.user!._id) });
});

router.get('/me', requireAuth, async (req, res) => {
  const [user] = await db.select(publicUserColumns).from(users).where(eq(users._id, req.user!._id));
  res.json({ user, permissions: req.user!.permissions });
});

router.post('/change-password', requireAuth, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }), req.body);
  const [user] = await db.select().from(users).where(eq(users._id, req.user!._id));
  if (!user || !(await bcrypt.compare(body.currentPassword, user.passwordHash))) throw badRequest('Current password is incorrect');
  await db
    .update(users)
    .set({ passwordHash: await bcrypt.hash(body.newPassword, env.bcryptRounds), mustChangePassword: false, updatedAt: new Date() })
    .where(eq(users._id, user._id));
  // end every other session
  await revokeSessions(user._id, req.user!.sessionId);
  await audit(req, { action: 'PASSWORD_CHANGED', entityType: 'User', entityId: user._id });
  res.json({ ok: true });
});

router.get('/bootstrap-status', async (_req, res) => {
  res.json({ needsAdmin: (await userCount()) === 0 });
});

export { revokeSessions };
export default router;
