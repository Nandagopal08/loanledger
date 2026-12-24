import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, ilike, lte, or, SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { auditLogs, likeTerm, countAll } from '../db/repo';
import { parse, idSchema, pagination, paged, isoDate } from '../utils/validate';

const router = Router();
router.get('/', async (req, res) => {
  const q = parse(pagination.extend({ actorId: idSchema.optional(), action: z.string().max(50).optional(), entityType: z.string().max(50).optional(), entityId: z.string().max(50).optional(), from: isoDate.optional(), to: isoDate.optional(), search: z.string().max(100).optional() }), req.query);
  const conds: Array<SQL | undefined> = [];
  if (q.actorId) conds.push(eq(auditLogs.actor, q.actorId));
  if (q.action) conds.push(eq(auditLogs.action, q.action));
  if (q.entityType) conds.push(eq(auditLogs.entityType, q.entityType));
  if (q.entityId) conds.push(eq(auditLogs.entityId, q.entityId));
  if (q.from) conds.push(gte(auditLogs.createdAt, new Date(`${q.from}T00:00:00+05:30`)));
  if (q.to) conds.push(lte(auditLogs.createdAt, new Date(`${q.to}T23:59:59.999+05:30`)));
  if (q.search) {
    const p = likeTerm(q.search);
    conds.push(or(ilike(auditLogs.summary, p), ilike(auditLogs.entityCode, p), ilike(auditLogs.actorName, p), ilike(auditLogs.action, p)));
  }
  const where = and(...conds);
  const [items, [{ n }]] = await Promise.all([
    db.select().from(auditLogs).where(where).orderBy(desc(auditLogs.createdAt)).limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ n: countAll }).from(auditLogs).where(where),
  ]);
  res.json(paged(items, n, q.page, q.limit));
});
export default router;
