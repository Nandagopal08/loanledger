import { and, eq, gt, inArray, lt, lte } from 'drizzle-orm';
import { db } from '../db/client';
import { instalments, loans, users, borrowers, sessions } from '../db/repo';
import { refreshOverdue } from '../services/loanService';
import { notify, checkPushReceipts } from '../services/notificationService';
import { getSettings } from '../services/settingsService';
import { today } from '../utils/dates';
import { addDays, formatINR, diffDays } from '../engine';

/**
 * Reminder run: notifies assigned staff about EMIs due soon, due today and overdue.
 * dedupeKey makes every reminder fire at most once per instalment per day.
 */
export async function runReminders(asOf = today()) {
  const settings = await getSettings();
  if (!settings.reminders.enabled) return { sent: 0 };
  const days = settings.reminders.daysBefore ?? 1;
  const insts = await db
    .select({
      _id: instalments._id,
      loan: instalments.loan,
      number: instalments.number,
      dueDate: instalments.dueDate,
      remaining: instalments.remaining,
      loanCode: loans.loanId,
      staff: loans.assignedStaff,
      borrowerName: borrowers.fullName,
    })
    .from(instalments)
    .innerJoin(loans, eq(loans._id, instalments.loan))
    .innerJoin(borrowers, eq(borrowers._id, instalments.borrower))
    .where(and(inArray(loans.status, ['ACTIVE', 'OVERDUE']), eq(instalments.cancelled, false), gt(instalments.remaining, 0), lte(instalments.dueDate, addDays(asOf, days))));
  let sent = 0;
  const overdueByStaff = new Map<string, { count: number; amount: number }>();
  for (const i of insts) {
    if (!i.staff) continue;
    if (i.dueDate < asOf) {
      const cur = overdueByStaff.get(i.staff) ?? { count: 0, amount: 0 };
      overdueByStaff.set(i.staff, { count: cur.count + 1, amount: cur.amount + i.remaining });
      continue;
    }
    const dueToday = i.dueDate === asOf;
    await notify([i.staff], {
      type: dueToday ? 'EMI_DUE' : 'EMI_UPCOMING',
      title: dueToday ? 'EMI due today' : `EMI due in ${diffDays(asOf, i.dueDate)} day(s)`,
      body: `${i.borrowerName} - ${i.loanCode} #${i.number}: ${formatINR(i.remaining)} due ${i.dueDate}`,
      data: { loanId: i.loan, instalmentId: i._id },
      dedupeKey: `${dueToday ? 'due' : 'upcoming'}:${i._id}:${asOf}`,
    });
    sent++;
  }
  for (const [staffId, s] of overdueByStaff) {
    await notify([staffId], {
      type: 'EMI_OVERDUE',
      title: 'Overdue collections',
      body: `${s.count} overdue instalment(s) totalling ${formatINR(s.amount)} need follow-up`,
      data: { screen: 'Overdue' },
      dedupeKey: `overdue-summary:${asOf}`,
    });
    sent++;
  }
  const total = [...overdueByStaff.values()].reduce((a, s) => ({ count: a.count + s.count, amount: a.amount + s.amount }), { count: 0, amount: 0 });
  if (total.count > 0) {
    const admins = await db.select({ _id: users._id }).from(users).where(and(eq(users.role, 'ADMIN'), eq(users.active, true)));
    await notify(admins.map((a) => a._id), { type: 'EMI_OVERDUE', title: 'Overdue summary', body: `${total.count} overdue instalment(s), ${formatINR(total.amount)} outstanding`, data: { screen: 'Overdue' }, dedupeKey: `admin-overdue:${asOf}` });
  }
  return { sent };
}

/** Expired login sessions are useless; remove them a day after expiry. */
export async function purgeSessions() {
  const r = await db.delete(sessions).where(lt(sessions.expiresAt, new Date(Date.now() - 24 * 3600 * 1000))).returning({ _id: sessions._id });
  return { removed: r.length };
}

const timers: NodeJS.Timeout[] = [];

async function safe(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    console.error(`[job:${name}]`, (e as Error).message);
  }
}

export function startScheduler() {
  const overdue = () => safe('overdue', () => refreshOverdue());
  const reminders = () => safe('reminders', () => runReminders());
  const receipts = () => safe('push-receipts', () => checkPushReceipts());
  const cleanup = () => safe('sessions', () => purgeSessions());
  timers.push(
    setTimeout(async () => {
      await overdue();
      await reminders();
      await cleanup();
    }, 2000),
  );
  timers.push(setInterval(overdue, 15 * 60 * 1000));
  timers.push(setInterval(reminders, 60 * 60 * 1000));
  timers.push(setInterval(receipts, 15 * 60 * 1000));
  timers.push(setInterval(cleanup, 6 * 60 * 60 * 1000));
}

export function stopScheduler() {
  timers.splice(0).forEach((t) => clearInterval(t));
}
