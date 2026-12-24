import { Router } from 'express';
import { z } from 'zod';
import { Expo } from 'expo-server-sdk';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { notifications, users, countAll } from '../db/repo';
import { parse, idSchema, pagination, paged } from '../utils/validate';
import { badRequest } from '../utils/errors';
import { requireAdmin } from '../middleware/auth';
import { notify } from '../services/notificationService';

const router = Router();

router.get('/', async (req, res) => {
  const q = parse(pagination.extend({ unread: z.enum(['true', 'false']).optional() }), req.query);
  const mine = eq(notifications.user, req.user!._id);
  const where = and(mine, q.unread === 'true' ? eq(notifications.read, false) : undefined);
  const [items, [{ n }], [{ unread }]] = await Promise.all([
    db.select().from(notifications).where(where).orderBy(desc(notifications.createdAt)).limit(q.limit).offset((q.page - 1) * q.limit),
    db.select({ n: countAll }).from(notifications).where(where),
    db.select({ unread: countAll }).from(notifications).where(and(mine, eq(notifications.read, false))),
  ]);
  res.json({ ...paged(items, n, q.page, q.limit), unread });
});

router.post('/read', async (req, res) => {
  const body = parse(z.object({ ids: z.array(idSchema).optional(), all: z.boolean().optional() }), req.body);
  if (!body.all && !body.ids?.length) {
    res.json({ updated: 0 });
    return;
  }
  const r = await db
    .update(notifications)
    .set({ read: true, readAt: new Date(), updatedAt: new Date() })
    .where(and(eq(notifications.user, req.user!._id), eq(notifications.read, false), body.all ? undefined : inArray(notifications._id, body.ids!)))
    .returning({ _id: notifications._id });
  res.json({ updated: r.length });
});

router.post('/push-token', async (req, res) => {
  const body = parse(z.object({ token: z.string().max(200) }), req.body);
  if (!Expo.isExpoPushToken(body.token)) throw badRequest('Not a valid Expo push token');
  // a device token belongs to one user at a time
  await db
    .update(users)
    .set({ pushTokens: sql`array_remove(${users.pushTokens}, ${body.token})` })
    .where(and(sql`${body.token} = any(${users.pushTokens})`, ne(users._id, req.user!._id)));
  await db
    .update(users)
    .set({ pushTokens: sql`array_append(array_remove(${users.pushTokens}, ${body.token}), ${body.token})` })
    .where(eq(users._id, req.user!._id));
  res.json({ ok: true });
});

router.delete('/push-token', async (req, res) => {
  const body = parse(z.object({ token: z.string().max(200) }), req.body);
  await db.update(users).set({ pushTokens: sql`array_remove(${users.pushTokens}, ${body.token})` }).where(eq(users._id, req.user!._id));
  res.json({ ok: true });
});

router.put('/preferences', async (req, res) => {
  const body = parse(z.object({ push: z.boolean(), upcoming: z.boolean(), overdue: z.boolean(), payments: z.boolean(), approvals: z.boolean() }).partial(), req.body);
  const [user] = await db
    .update(users)
    .set({ notificationPrefs: sql`${users.notificationPrefs} || ${JSON.stringify(body)}::jsonb`, updatedAt: new Date() })
    .where(eq(users._id, req.user!._id))
    .returning({ notificationPrefs: users.notificationPrefs });
  res.json({ notificationPrefs: user?.notificationPrefs });
});

/** Admin broadcast to staff (in-app + push). */
router.post('/broadcast', requireAdmin, async (req, res) => {
  const body = parse(z.object({ title: z.string().trim().min(2).max(100), body: z.string().trim().min(2).max(500), staffIds: z.array(idSchema).optional() }), req.body);
  const ids = body.staffIds?.length
    ? body.staffIds
    : (await db.select({ _id: users._id }).from(users).where(and(eq(users.role, 'STAFF'), eq(users.active, true)))).map((u) => u._id);
  await notify(ids, { type: 'STAFF', title: body.title, body: body.body });
  res.json({ sentTo: ids.length });
});

export default router;
