import { RequestHandler, Request } from 'express';
import jwt from 'jsonwebtoken';
import { and, eq } from 'drizzle-orm';
import { env } from '../config/env';
import { db } from '../db/client';
import { sessions, users } from '../db/schema';
import { forbidden, unauthorized } from '../utils/errors';

interface TokenPayload {
  sub: string;
  jti: string;
  role: string;
}

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw unauthorized();
  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'], issuer: 'loanledger' }) as TokenPayload;
  } catch {
    throw unauthorized('Session expired or invalid. Please sign in again.');
  }
  const [row] = await db
    .select({
      sessionId: sessions._id,
      revokedAt: sessions.revokedAt,
      expiresAt: sessions.expiresAt,
      userId: users._id,
      name: users.name,
      email: users.email,
      role: users.role,
      active: users.active,
      permissions: users.permissions,
    })
    .from(sessions)
    .innerJoin(users, eq(users._id, sessions.user))
    .where(and(eq(sessions.jti, payload.jti), eq(sessions.user, payload.sub)));
  if (!row || row.revokedAt || row.expiresAt < new Date()) {
    throw unauthorized('Session has ended. Please sign in again.');
  }
  if (!row.active) throw unauthorized('Account is inactive');
  req.user = {
    id: row.userId,
    _id: row.userId,
    name: row.name,
    email: row.email,
    role: row.role,
    permissions: { canCreateLoans: row.role === 'ADMIN' || Boolean(row.permissions?.canCreateLoans) },
    sessionId: row.sessionId,
  };
  next();
};

export function requireRole(...roles: Array<'ADMIN' | 'STAFF'>): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) throw forbidden();
    next();
  };
}

export const requireAdmin = requireRole('ADMIN');

export function isAdmin(req: Request): boolean {
  return req.user?.role === 'ADMIN';
}

export function assertCanAccess(req: Request, assignedStaff: unknown): void {
  if (isAdmin(req)) return;
  const id = assignedStaff && typeof assignedStaff === 'object' && '_id' in assignedStaff ? (assignedStaff as { _id: unknown })._id : assignedStaff;
  if (!id || String(id) !== req.user!.id) throw forbidden('This record is not assigned to you');
}
