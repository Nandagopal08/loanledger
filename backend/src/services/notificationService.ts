import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { Expo, ExpoPushMessage, ExpoPushTicket } from 'expo-server-sdk';
import { db } from '../db/client';
import { notifications, users, NotificationType, PushInfo } from '../db/schema';
import { env } from '../config/env';

export interface NotifyInput {
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /** Same key + user = sent once. Used so reminder jobs never spam. */
  dedupeKey?: string;
}

const expo = new Expo({ accessToken: env.expoAccessToken || undefined });

const PREF_FOR_TYPE: Record<NotificationType, 'upcoming' | 'overdue' | 'payments' | 'approvals' | null> = {
  EMI_UPCOMING: 'upcoming',
  EMI_DUE: 'upcoming',
  EMI_OVERDUE: 'overdue',
  PAYMENT_RECEIVED: 'payments',
  LOAN_APPROVED: 'approvals',
  LOAN_PENDING_APPROVAL: 'approvals',
  STAFF: null,
};

async function setPush(id: string, push: Partial<PushInfo>) {
  await db
    .update(notifications)
    .set({ push: sql`${notifications.push} || ${JSON.stringify(push)}::jsonb`, updatedAt: new Date() })
    .where(eq(notifications._id, id));
}

/**
 * Store an in-app notification for each user and, if allowed, push it via Expo.
 * Notification failures never break the business operation that triggered them.
 */
export async function notify(userIds: Array<string | null | undefined>, input: NotifyInput): Promise<void> {
  try {
    const ids = [...new Set(userIds.filter((v): v is string => Boolean(v)).map(String))];
    if (!ids.length) return;
    const list = await db
      .select({ _id: users._id, pushTokens: users.pushTokens, notificationPrefs: users.notificationPrefs })
      .from(users)
      .where(and(inArray(users._id, ids), eq(users.active, true)));
    for (const u of list) {
      const dedupeKey = input.dedupeKey ? `${input.dedupeKey}:${u._id}` : undefined;
      const [row] = await db
        .insert(notifications)
        .values({ user: u._id, type: input.type, title: input.title, body: input.body, data: input.data ?? {}, dedupeKey })
        .onConflictDoNothing()
        .returning({ _id: notifications._id });
      if (!row) continue; // already sent
      const pref = PREF_FOR_TYPE[input.type];
      const prefs = (u.notificationPrefs ?? {}) as Record<string, boolean | undefined>;
      const wantsPush = prefs.push !== false && (pref === null || prefs[pref] !== false);
      if (!env.pushEnabled || !wantsPush) {
        await setPush(row._id, { status: 'DISABLED', ticketIds: [] });
        continue;
      }
      const tokens = (u.pushTokens ?? []).filter((t) => Expo.isExpoPushToken(t));
      if (tokens.length === 0) {
        await setPush(row._id, { status: 'NO_DEVICE', ticketIds: [] });
        continue;
      }
      await sendPush(row._id, tokens, input);
    }
  } catch (e) {
    if (!env.isTest) console.error('[notify] failed', e);
  }
}

export async function notifyAdmins(input: NotifyInput): Promise<void> {
  const admins = await db.select({ _id: users._id }).from(users).where(and(eq(users.role, 'ADMIN'), eq(users.active, true)));
  await notify(admins.map((a) => a._id), input);
}

async function sendPush(notificationId: string, tokens: string[], input: NotifyInput) {
  const messages: ExpoPushMessage[] = tokens.map((to) => ({
    to,
    title: input.title,
    body: input.body,
    data: { ...input.data, type: input.type, notificationId },
    sound: 'default',
    channelId: 'default',
  }));
  const ticketIds: string[] = [];
  const errors: string[] = [];
  try {
    for (const chunk of expo.chunkPushNotifications(messages)) {
      const tickets: ExpoPushTicket[] = await expo.sendPushNotificationsAsync(chunk);
      for (const t of tickets) {
        if (t.status === 'ok') ticketIds.push(t.id);
        else errors.push(t.message);
      }
    }
  } catch (e) {
    errors.push((e as Error).message);
  }
  // SENT = accepted by Expo. Only the receipt check below may mark DELIVERED.
  await setPush(notificationId, { status: ticketIds.length ? 'SENT' : 'FAILED', ticketIds, ...(errors.length ? { error: errors.join('; ') } : {}) });
}

/** Poll Expo push receipts for SENT notifications and record the confirmed outcome. */
export async function checkPushReceipts(): Promise<{ checked: number }> {
  const pending = await db
    .select({ _id: notifications._id, push: notifications.push })
    .from(notifications)
    .where(and(sql`${notifications.push}->>'status' = 'SENT'`, gt(notifications.createdAt, new Date(Date.now() - 24 * 3600 * 1000))))
    .limit(500);
  const byTicket = new Map<string, string>();
  for (const n of pending) for (const t of n.push?.ticketIds ?? []) byTicket.set(t, n._id);
  if (byTicket.size === 0) return { checked: 0 };
  const results = new Map<string, { ok: boolean; error?: string }>();
  for (const chunk of expo.chunkPushNotificationReceiptIds([...byTicket.keys()])) {
    try {
      const receipts = await expo.getPushNotificationReceiptsAsync(chunk);
      for (const [ticketId, r] of Object.entries(receipts)) {
        const nid = byTicket.get(ticketId)!;
        const prev = results.get(nid);
        const ok = r.status === 'ok';
        results.set(nid, { ok: (prev?.ok ?? false) || ok, error: ok ? prev?.error : r.message });
      }
    } catch (e) {
      console.error('[push] receipt check failed', (e as Error).message);
    }
  }
  for (const [nid, r] of results) {
    await setPush(nid, { status: r.ok ? 'DELIVERED' : 'FAILED', ...(r.error ? { error: r.error } : {}), checkedAt: new Date().toISOString() });
  }
  return { checked: results.size };
}
