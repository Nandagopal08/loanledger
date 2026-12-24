import { Request } from 'express';
import { and, asc, between, desc, eq, gt, gte, inArray, lt, lte, sql, SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { loans, instalments, payments, borrowers, users, populate, sumOf, sumIf, countIf, countAll } from '../db/repo';
import { isAdmin } from '../middleware/auth';
import { today } from '../utils/dates';
import { addDays, addMonthsAnchored, parseISODate, formatISODate, diffDays } from '../engine';

export const LIVE_STATUSES = ['ACTIVE', 'OVERDUE'] as const;

export interface Scopes {
  loan?: SQL;
  borrower?: SQL;
  payment?: SQL;
}

/** Row filters limiting staff to their own records. Admins see everything (undefined = no filter). */
export function scopes(req: Request): Scopes {
  if (isAdmin(req)) return {};
  const me = req.user!._id;
  return { loan: eq(loans.assignedStaff, me), borrower: eq(borrowers.assignedStaff, me), payment: eq(payments.receivedBy, me) };
}

/** Subquery of live loan ids within a scope, for `instalments.loan IN (...)`. */
export function liveLoans(loanScope?: SQL) {
  return db.select({ id: loans._id }).from(loans).where(and(loanScope, inArray(loans.status, [...LIVE_STATUSES])));
}

/** Monday of the ISO week containing d. */
export function weekStart(d: string): string {
  const { y, m, d: day } = parseISODate(d);
  const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay(); // 0 = Sunday
  return addDays(d, -((dow + 6) % 7));
}

export async function sumPayments(cond?: SQL) {
  const [r] = await db
    .select({
      amount: sumOf(payments.amount),
      interest: sumOf(payments.interestComponent),
      principal: sumOf(payments.principalComponent),
      lateFee: sumOf(payments.lateFeeComponent),
      count: countAll,
    })
    .from(payments)
    .where(cond);
  return r;
}

async function seriesBy(cond: SQL | undefined, key: SQL<string>) {
  const rows = await db
    .select({ key, amount: sumOf(payments.amount), count: countAll })
    .from(payments)
    .where(cond)
    .groupBy(key);
  return new Map(rows.map((r) => [r.key, { amount: r.amount, count: r.count }]));
}

export const periodKey = {
  day: sql<string>`${payments.businessDate}::text`,
  week: sql<string>`date_trunc('week', ${payments.businessDate})::date::text`,
  month: sql<string>`to_char(${payments.businessDate}, 'YYYY-MM')`,
  year: sql<string>`to_char(${payments.businessDate}, 'YYYY')`,
};

export async function collectionSeries(paymentScope?: SQL, t = today()) {
  // daily: last 14 days
  const dayFrom = addDays(t, -13);
  const daily = await seriesBy(and(paymentScope, between(payments.businessDate, dayFrom, t)), periodKey.day);
  const dailyOut = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(dayFrom, i);
    return { label: d.slice(5), key: d, ...(daily.get(d) ?? { amount: 0, count: 0 }) };
  });
  // weekly: last 12 ISO weeks (Monday start)
  const wk0 = addDays(weekStart(t), -7 * 11);
  const weekly = await seriesBy(and(paymentScope, between(payments.businessDate, wk0, t)), periodKey.week);
  const weeklyOut = Array.from({ length: 12 }, (_, i) => {
    const k = addDays(wk0, 7 * i);
    return { label: k.slice(5), key: k, ...(weekly.get(k) ?? { amount: 0, count: 0 }) };
  });
  // monthly: last 12 months
  const { y, m } = parseISODate(t);
  const m0 = addMonthsAnchored(formatISODate(y, m, 1), -11);
  const monthly = await seriesBy(and(paymentScope, between(payments.businessDate, m0, t)), periodKey.month);
  const monthlyOut = Array.from({ length: 12 }, (_, i) => {
    const k = addMonthsAnchored(m0, i).slice(0, 7);
    const label = new Date(`${k}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' });
    return { label, key: k, ...(monthly.get(k) ?? { amount: 0, count: 0 }) };
  });
  // yearly: last 5 years
  const yearly = await seriesBy(and(paymentScope, between(payments.businessDate, `${y - 4}-01-01`, t)), periodKey.year);
  const yearlyOut = Array.from({ length: 5 }, (_, i) => {
    const k = String(y - 4 + i);
    return { label: k, key: k, ...(yearly.get(k) ?? { amount: 0, count: 0 }) };
  });
  return { daily: dailyOut, weekly: weeklyOut, monthly: monthlyOut, yearly: yearlyOut };
}

const openInstalment = and(eq(instalments.cancelled, false), gt(instalments.remaining, 0));

export async function dashboard(req: Request) {
  const s = scopes(req);
  const t = today();
  const live = liveLoans(s.loan);
  const isLive = inArray(loans.status, [...LIVE_STATUSES]);

  const [loanAgg] = await db
    .select({
      distributed: sumIf(inArray(loans.status, ['ACTIVE', 'OVERDUE', 'COMPLETED']), loans.principal),
      outstandingPrincipal: sumIf(isLive, loans.outstandingPrincipal),
      outstandingTotal: sumIf(isLive, loans.outstandingTotal),
      active: countIf(isLive),
      closed: countIf(eq(loans.status, 'COMPLETED')),
      pending: countIf(eq(loans.status, 'PENDING_APPROVAL')),
      approved: countIf(eq(loans.status, 'APPROVED')),
    })
    .from(loans)
    .where(s.loan);

  const overdueInst = await db
    .select({ loan: instalments.loan, amount: sumOf(instalments.remaining) })
    .from(instalments)
    .where(and(inArray(instalments.loan, live), openInstalment, lt(instalments.dueDate, t)))
    .groupBy(instalments.loan);
  const [dueToday] = await db
    .select({ expected: sumOf(sql`${instalments.emiAmount} + ${instalments.lateFeeDue}`), pending: sumOf(instalments.remaining), count: countAll })
    .from(instalments)
    .where(and(inArray(instalments.loan, live), eq(instalments.cancelled, false), eq(instalments.dueDate, t)));

  const allTime = await sumPayments(s.payment);
  const todays = await sumPayments(and(s.payment, eq(payments.businessDate, t)));
  const [{ borrowers: borrowerCount }] = await db.select({ borrowers: countAll }).from(borrowers).where(and(s.borrower, eq(borrowers.active, true)));
  const staff = isAdmin(req) ? (await db.select({ n: countAll }).from(users).where(and(eq(users.role, 'STAFF'), eq(users.active, true))))[0].n : undefined;

  const freq = await db
    .select({ frequency: loans.frequency, count: countAll, principal: sumOf(loans.principal) })
    .from(loans)
    .where(and(s.loan, inArray(loans.status, [...LIVE_STATUSES, 'COMPLETED'])))
    .groupBy(loans.frequency);

  const monthStart = `${t.slice(0, 7)}-01`;
  const staffPerf = await db
    .select({ staffId: payments.receivedBy, name: users.name, amount: sumOf(payments.amount), count: countAll })
    .from(payments)
    .innerJoin(users, eq(users._id, payments.receivedBy))
    .where(and(s.payment, between(payments.businessDate, monthStart, t)))
    .groupBy(payments.receivedBy, users.name)
    .orderBy(desc(sumOf(payments.amount)));

  const recent: Array<Record<string, unknown>> = await db.select().from(payments).where(s.payment).orderBy(desc(payments.paidAt)).limit(10);
  await populate(recent, 'borrower', borrowers, ['fullName', 'borrowerId']);
  await populate(recent, 'loan', loans, ['loanId']);
  await populate(recent, 'receivedBy', users, ['name']);

  const upcoming: Array<Record<string, unknown> & { dueDate: string }> = await db
    .select()
    .from(instalments)
    .where(and(inArray(instalments.loan, live), openInstalment, gte(instalments.dueDate, t), lte(instalments.dueDate, addDays(t, 7))))
    .orderBy(asc(instalments.dueDate), asc(instalments.number))
    .limit(20);
  await populate(upcoming, 'borrower', borrowers, ['fullName', 'borrowerId', 'mobile']);
  await populate(upcoming, 'loan', loans, ['loanId', 'frequency']);

  return {
    asOf: t,
    totals: {
      totalDistributed: loanAgg.distributed,
      principalOutstanding: loanAgg.outstandingPrincipal,
      totalOutstanding: loanAgg.outstandingTotal,
      interestCollected: allTime.interest,
      totalCollected: allTime.amount,
      todayCollection: todays.amount,
      todayCollectionCount: todays.count,
      todayExpected: dueToday.expected,
      todayPending: dueToday.pending,
      activeLoans: loanAgg.active,
      closedLoans: loanAgg.closed,
      pendingApproval: loanAgg.pending,
      approvedNotDisbursed: loanAgg.approved,
      overdueLoans: overdueInst.length,
      overdueAmount: overdueInst.reduce((a, r) => a + r.amount, 0),
      borrowers: borrowerCount,
      staff,
    },
    charts: {
      ...(await collectionSeries(s.payment, t)),
      byFrequency: freq,
      staffPerformance: staffPerf,
    },
    recentTransactions: recent,
    upcomingEmis: upcoming.map((i) => ({ ...i, daysToDue: diffDays(t, i.dueDate) })),
  };
}

/** Per-staff performance (admin: all staff; staff: only themselves). */
export async function staffPerformance(req: Request, staffId?: string) {
  const t = today();
  const monthStart = `${t.slice(0, 7)}-01`;
  const filter = and(eq(users.role, 'STAFF'), !isAdmin(req) ? eq(users._id, req.user!._id) : staffId ? eq(users._id, staffId) : undefined);
  const staff = await db.select({ _id: users._id, name: users.name, employeeCode: users.employeeCode, active: users.active }).from(users).where(filter).orderBy(asc(users.name));
  const out = [];
  for (const u of staff) {
    const live = liveLoans(eq(loans.assignedStaff, u._id));
    const [all, todayC, month] = await Promise.all([
      sumPayments(eq(payments.receivedBy, u._id)),
      sumPayments(and(eq(payments.receivedBy, u._id), eq(payments.businessDate, t))),
      sumPayments(and(eq(payments.receivedBy, u._id), between(payments.businessDate, monthStart, t))),
    ]);
    const [pend] = await db
      .select({
        pending: sumIf(lte(instalments.dueDate, t), instalments.remaining),
        overdue: sumIf(lt(instalments.dueDate, t), instalments.remaining),
        outstanding: sumOf(instalments.remaining),
      })
      .from(instalments)
      .where(and(inArray(instalments.loan, live), openInstalment));
    const [{ n: activeLoans }] = await db.select({ n: countAll }).from(loans).where(and(eq(loans.assignedStaff, u._id), inArray(loans.status, [...LIVE_STATUSES])));
    const [{ n: borrowerCount }] = await db.select({ n: countAll }).from(borrowers).where(and(eq(borrowers.assignedStaff, u._id), eq(borrowers.active, true)));
    out.push({
      staffId: u._id,
      name: u.name,
      employeeCode: u.employeeCode,
      active: u.active,
      totalCollected: all.amount,
      collectionCount: all.count,
      todayCollection: todayC.amount,
      monthCollection: month.amount,
      borrowers: borrowerCount,
      activeLoans,
      pendingCollections: pend.pending,
      overdueCollections: pend.overdue,
      outstanding: pend.outstanding,
    });
  }
  return out;
}
