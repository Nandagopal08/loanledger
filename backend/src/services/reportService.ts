import { Request } from 'express';
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte, sql, SQL } from 'drizzle-orm';
import { db } from '../db/client';
import { loans, instalments, payments, borrowers, users, populate, sumOf, sumIf, countIf, countAll } from '../db/repo';
import { isAdmin } from '../middleware/auth';
import { today } from '../utils/dates';
import { badRequest } from '../utils/errors';
import { addDays, diffDays, overdueBucket } from '../engine';
import { TableColumn, ReportData, METHOD_LABELS } from './pdfService';
import { scopes, periodKey, liveLoans } from './dashboardService';

export const REPORT_TYPES = {
  'daily-collection': 'Daily collection report',
  'weekly-collection': 'Weekly collection report',
  'monthly-collection': 'Monthly collection report',
  'yearly-collection': 'Yearly collection report',
  borrowers: 'Borrower report',
  disbursements: 'Loan disbursement report',
  outstanding: 'Outstanding loan report',
  overdue: 'Overdue loan report',
  'staff-collection': 'Staff collection report',
  'interest-income': 'Interest income report',
  'closed-loans': 'Closed loan report',
  transactions: 'Payment transaction report',
} as const;
export type ReportType = keyof typeof REPORT_TYPES;

export interface ReportFilters {
  from?: string;
  to?: string;
  staffId?: string;
  borrowerId?: string;
  frequency?: string;
  status?: string;
  method?: string;
}

const LIVE = ['ACTIVE', 'OVERDUE'] as const;
type LoanStatusT = (typeof loans.$inferSelect)['status'];
type FrequencyT = (typeof loans.$inferSelect)['frequency'];
type MethodT = (typeof payments.$inferSelect)['method'];

function money(key: string, label: string): TableColumn {
  return { key, label, type: 'money' };
}

function totalsOf(rows: Array<Record<string, unknown>>, columns: TableColumn[], labelKey: string) {
  const t: Record<string, unknown> = { [labelKey]: 'Total' };
  for (const c of columns) if (c.type === 'money' || (c.type === 'number' && c.key === 'count')) t[c.key] = rows.reduce((a, r) => a + Number(r[c.key] ?? 0), 0);
  return t;
}

/** IST day boundaries for timestamp filters. */
const startOfDay = (d: string) => new Date(`${d}T00:00:00+05:30`);
const endOfDay = (d: string) => new Date(`${d}T23:59:59.999+05:30`);

/** Role scoping plus the user's filters, as SQL conditions for payments, loans and borrowers. */
function buildFilters(req: Request, f: ReportFilters) {
  const s = scopes(req);
  const pay: Array<SQL | undefined> = [s.payment];
  const loan: Array<SQL | undefined> = [s.loan];
  const borrower: Array<SQL | undefined> = [s.borrower];
  if (f.from) pay.push(gte(payments.businessDate, f.from));
  if (f.to) pay.push(lte(payments.businessDate, f.to));
  if (f.staffId && isAdmin(req)) {
    pay.push(eq(payments.receivedBy, f.staffId));
    loan.push(eq(loans.assignedStaff, f.staffId));
    borrower.push(eq(borrowers.assignedStaff, f.staffId));
  }
  if (f.borrowerId) {
    pay.push(eq(payments.borrower, f.borrowerId));
    loan.push(eq(loans.borrower, f.borrowerId));
    borrower.push(eq(borrowers._id, f.borrowerId));
  }
  if (f.method) pay.push(eq(payments.method, f.method as MethodT));
  if (f.frequency) loan.push(eq(loans.frequency, f.frequency as FrequencyT));
  const loanTerms = [...loan];
  if (f.status && f.status !== 'INACTIVE') loan.push(eq(loans.status, f.status as LoanStatusT));
  // payment reports filtered by a loan attribute
  if (f.frequency || (f.status && f.status !== 'INACTIVE')) {
    pay.push(inArray(payments.loan, db.select({ id: loans._id }).from(loans).where(and(...loan))));
  }
  return { pay: and(...pay), loan: and(...loan), loanNoStatus: and(...loanTerms), borrower: and(...borrower) };
}

async function collectionByPeriod(pay: SQL | undefined, key: SQL<string>, label: string) {
  const rows = await db
    .select({
      period: key,
      count: countAll,
      amount: sumOf(payments.amount),
      principal: sumOf(payments.principalComponent),
      interest: sumOf(payments.interestComponent),
      lateFee: sumOf(payments.lateFeeComponent),
    })
    .from(payments)
    .where(pay)
    .groupBy(key)
    .orderBy(key);
  const columns: TableColumn[] = [
    { key: 'period', label, type: label === 'Date' || label === 'Week starting' ? 'date' : 'text' },
    { key: 'count', label: 'Payments', type: 'number' },
    money('amount', 'Collected'),
    money('principal', 'Principal'),
    money('interest', 'Interest'),
    money('lateFee', 'Late fees'),
  ];
  return { columns, rows: rows as Array<Record<string, unknown>>, totals: totalsOf(rows, columns, 'period') };
}

export async function runReport(req: Request, type: ReportType, f: ReportFilters): Promise<ReportData> {
  if (!(type in REPORT_TYPES)) throw badRequest('Unknown report type');
  const t = today();
  const flt = buildFilters(req, f);
  let columns: TableColumn[] = [];
  let rows: Array<Record<string, unknown>> = [];
  let totals: Record<string, unknown> | undefined;

  switch (type) {
    case 'daily-collection':
    case 'weekly-collection':
    case 'monthly-collection':
    case 'yearly-collection': {
      const key = { 'daily-collection': periodKey.day, 'weekly-collection': periodKey.week, 'monthly-collection': periodKey.month, 'yearly-collection': periodKey.year }[type];
      const label = { 'daily-collection': 'Date', 'weekly-collection': 'Week starting', 'monthly-collection': 'Month', 'yearly-collection': 'Year' }[type];
      ({ columns, rows, totals } = await collectionByPeriod(flt.pay, key, label));
      break;
    }
    case 'transactions': {
      const list: Array<Record<string, any>> = await db.select().from(payments).where(flt.pay).orderBy(desc(payments.paidAt)).limit(5000);
      await populate(list, 'borrower', borrowers, ['fullName', 'borrowerId']);
      await populate(list, 'loan', loans, ['loanId']);
      await populate(list, 'receivedBy', users, ['name']);
      columns = [
        { key: 'paidAt', label: 'Date & time', type: 'datetime', width: 1.4 },
        { key: 'paymentId', label: 'Payment ID' },
        { key: 'receiptNumber', label: 'Receipt' },
        { key: 'loan', label: 'Loan' },
        { key: 'borrower', label: 'Borrower', width: 1.4 },
        { key: 'type', label: 'Type' },
        { key: 'method', label: 'Method' },
        { key: 'reference', label: 'Reference' },
        money('amount', 'Amount'),
        { key: 'staff', label: 'Received by' },
      ];
      rows = list.map((p) => ({
        paidAt: p.paidAt,
        paymentId: p.paymentId,
        receiptNumber: p.receiptNumber,
        loan: p.loan?.loanId,
        borrower: p.borrower ? `${p.borrower.fullName} (${p.borrower.borrowerId})` : '',
        type: p.type,
        method: METHOD_LABELS[p.method] ?? p.method,
        reference: p.reference,
        amount: p.amount,
        staff: p.receivedBy?.name,
      }));
      totals = totalsOf(rows, columns, 'paidAt');
      break;
    }
    case 'interest-income': {
      const r = await collectionByPeriod(flt.pay, periodKey.month, 'Month');
      columns = [r.columns[0], money('interest', 'Interest income'), money('lateFee', 'Late fee income'), money('principal', 'Principal recovered'), money('amount', 'Total collected')];
      rows = r.rows;
      totals = r.totals;
      break;
    }
    case 'staff-collection': {
      const agg = await db
        .select({
          staff: users.name,
          code: users.employeeCode,
          count: countAll,
          amount: sumOf(payments.amount),
          principal: sumOf(payments.principalComponent),
          interest: sumOf(payments.interestComponent),
          cash: sumIf(eq(payments.method, 'CASH'), payments.amount),
          digital: sumIf(sql`${payments.method} <> 'CASH'`, payments.amount),
        })
        .from(payments)
        .innerJoin(users, eq(users._id, payments.receivedBy))
        .where(flt.pay)
        .groupBy(users._id, users.name, users.employeeCode)
        .orderBy(desc(sumOf(payments.amount)));
      columns = [{ key: 'staff', label: 'Staff', width: 1.4 }, { key: 'code', label: 'Code' }, { key: 'count', label: 'Payments', type: 'number' }, money('amount', 'Collected'), money('principal', 'Principal'), money('interest', 'Interest'), money('cash', 'Cash'), money('digital', 'Non-cash')];
      rows = agg;
      totals = totalsOf(rows, columns, 'staff');
      break;
    }
    case 'borrowers': {
      const activeCond = f.status === 'INACTIVE' ? eq(borrowers.active, false) : f.status === 'ACTIVE' ? eq(borrowers.active, true) : undefined;
      const list: Array<Record<string, any>> = await db.select().from(borrowers).where(and(flt.borrower, activeCond)).orderBy(asc(borrowers.borrowerId));
      await populate(list, 'assignedStaff', users, ['name']);
      const ids = list.map((b) => b._id as string);
      const isLive = inArray(loans.status, [...LIVE]);
      const agg = ids.length
        ? await db
            .select({
              borrower: loans.borrower,
              loans: countAll,
              principal: sumIf(inArray(loans.status, [...LIVE, 'COMPLETED']), loans.principal),
              outstanding: sumIf(isLive, loans.outstandingTotal),
              overdue: sumIf(isLive, loans.overdueAmount),
              active: countIf(isLive),
            })
            .from(loans)
            .where(inArray(loans.borrower, ids))
            .groupBy(loans.borrower)
        : [];
      const by = new Map(agg.map((a) => [a.borrower, a]));
      columns = [{ key: 'borrowerId', label: 'Borrower ID' }, { key: 'fullName', label: 'Name', width: 1.5 }, { key: 'mobile', label: 'Mobile' }, { key: 'city', label: 'City' }, { key: 'staff', label: 'Staff' }, { key: 'registrationDate', label: 'Registered', type: 'date' }, { key: 'loans', label: 'Loans', type: 'number' }, money('principal', 'Borrowed'), money('outstanding', 'Outstanding'), money('overdue', 'Overdue')];
      rows = list.map((b) => {
        const a = by.get(b._id);
        return { borrowerId: b.borrowerId, fullName: b.fullName, mobile: b.mobile, city: b.city, staff: b.assignedStaff?.name, registrationDate: b.registrationDate, loans: a?.loans ?? 0, principal: a?.principal ?? 0, outstanding: a?.outstanding ?? 0, overdue: a?.overdue ?? 0 };
      });
      totals = totalsOf(rows, columns, 'borrowerId');
      break;
    }
    case 'disbursements':
    case 'outstanding':
    case 'closed-loans': {
      let q: SQL | undefined;
      if (type === 'disbursements') {
        q = and(flt.loan, isNotNull(loans.disbursementDate), f.from ? gte(loans.disbursementDate, f.from) : undefined, f.to ? lte(loans.disbursementDate, f.to) : undefined);
      } else if (type === 'outstanding') {
        q = and(flt.loanNoStatus, f.status && (LIVE as readonly string[]).includes(f.status) ? eq(loans.status, f.status as LoanStatusT) : inArray(loans.status, [...LIVE]));
      } else {
        q = and(flt.loanNoStatus, eq(loans.status, 'COMPLETED'), f.from ? gte(loans.closedAt, startOfDay(f.from)) : undefined, f.to ? lte(loans.closedAt, endOfDay(f.to)) : undefined);
      }
      const list: Array<Record<string, any>> = await db.select().from(loans).where(q).orderBy(asc(loans.loanId));
      await populate(list, 'borrower', borrowers, ['fullName', 'borrowerId']);
      await populate(list, 'assignedStaff', users, ['name']);
      const common: TableColumn[] = [{ key: 'loanId', label: 'Loan ID', width: 1.3 }, { key: 'borrower', label: 'Borrower', width: 1.8 }, { key: 'frequency', label: 'Frequency' }, { key: 'interest', label: 'Interest' }, money('principal', 'Principal')];
      if (type === 'disbursements') {
        columns = [...common, money('processingFee', 'Fee'), money('net', 'Net disbursed'), { key: 'disbursementDate', label: 'Disbursed', type: 'date' }, money('emiAmount', 'EMI'), { key: 'staff', label: 'Staff' }];
      } else if (type === 'outstanding') {
        columns = [...common, money('totalPaid', 'Paid'), money('outstandingPrincipal', 'Principal O/S'), money('outstandingTotal', 'Total O/S'), money('overdueAmount', 'Overdue'), { key: 'status', label: 'Status' }, { key: 'maturityDate', label: 'Maturity', type: 'date' }];
      } else {
        columns = [...common, money('totalPaid', 'Total paid'), money('interestPaid', 'Interest paid'), money('interestWaived', 'Interest waived'), { key: 'closureType', label: 'Closure' }, { key: 'closedAt', label: 'Closed on', type: 'datetime' }];
      }
      rows = list.map((l) => ({
        ...l,
        borrower: l.borrower ? `${l.borrower.fullName} (${l.borrower.borrowerId})` : '',
        interest: `${l.interestType === 'FLAT' ? 'Flat' : 'Reducing'} ${l.annualRatePercent}%`,
        net: l.principal - (l.processingFee ?? 0),
        staff: l.assignedStaff?.name,
      }));
      totals = totalsOf(rows, columns, 'loanId');
      break;
    }
    case 'overdue': {
      const live = db.select({ id: loans._id }).from(loans).where(and(flt.loanNoStatus, inArray(loans.status, [...LIVE])));
      const insts: Array<Record<string, any>> = await db
        .select()
        .from(instalments)
        .where(and(inArray(instalments.loan, live), eq(instalments.cancelled, false), sql`${instalments.remaining} > 0`, lt(instalments.dueDate, t), f.from ? gte(instalments.dueDate, f.from) : undefined, f.to ? lte(instalments.dueDate, f.to) : undefined))
        .orderBy(asc(instalments.dueDate));
      await populate(insts, 'borrower', borrowers, ['fullName', 'borrowerId', 'mobile']);
      await populate(insts, 'loan', loans, ['loanId', 'frequency']);
      await populate(insts, 'assignedStaff', users, ['name']);
      columns = [{ key: 'loanId', label: 'Loan ID' }, { key: 'borrower', label: 'Borrower', width: 1.5 }, { key: 'mobile', label: 'Mobile' }, { key: 'number', label: 'Inst #', type: 'number' }, { key: 'dueDate', label: 'Due date', type: 'date' }, { key: 'days', label: 'Days overdue', type: 'number' }, { key: 'bucket', label: 'Bucket' }, money('emiAmount', 'EMI'), money('lateFeeDue', 'Late fee'), money('remaining', 'Overdue amount'), { key: 'staff', label: 'Staff' }];
      rows = insts.map((i) => {
        const days = diffDays(i.dueDate, t);
        return { loanId: i.loan?.loanId, borrower: i.borrower ? `${i.borrower.fullName} (${i.borrower.borrowerId})` : '', mobile: i.borrower?.mobile, number: i.number, dueDate: i.dueDate, days, bucket: overdueBucket(days), emiAmount: i.emiAmount, lateFeeDue: i.lateFeeDue, remaining: i.remaining, staff: i.assignedStaff?.name };
      });
      totals = totalsOf(rows, columns, 'loanId');
      break;
    }
  }
  const sub = [f.from && `From ${f.from}`, f.to && `to ${f.to}`, f.method && `Method ${f.method}`, f.frequency && `Frequency ${f.frequency}`, f.status && `Status ${f.status}`].filter(Boolean).join(' ');
  return { title: REPORT_TYPES[type], subtitle: sub || undefined, columns, rows, totals, generatedAt: new Date(), generatedBy: req.user!.name };
}

/** Overdue list with ageing buckets, for the overdue management screen. One row per loan, aged by its oldest unpaid instalment. */
export async function overdueList(req: Request, opts: { staffId?: string; borrowerId?: string; bucket?: string; page: number; limit: number }) {
  const t = today();
  const s = scopes(req);
  const loanCond = and(s.loan, opts.staffId && isAdmin(req) ? eq(loans.assignedStaff, opts.staffId) : undefined, opts.borrowerId ? eq(loans.borrower, opts.borrowerId) : undefined);
  const live = liveLoans(loanCond);
  const oldestDue = sql<string>`min(${instalments.dueDate})::text`;
  const base = and(inArray(instalments.loan, live), eq(instalments.cancelled, false), sql`${instalments.remaining} > 0`, lt(instalments.dueDate, t));

  const bucketRange: Record<string, [number, number]> = { '1-7': [1, 7], '8-15': [8, 15], '16-30': [16, 30], '30+': [31, 100000] };
  const having: SQL[] = [];
  if (opts.bucket && bucketRange[opts.bucket]) {
    const [minD, maxD] = bucketRange[opts.bucket];
    having.push(sql`min(${instalments.dueDate}) <= ${addDays(t, -minD)}::date`);
    if (maxD < 100000) having.push(sql`min(${instalments.dueDate}) >= ${addDays(t, -maxD)}::date`);
  }
  const grouped = db
    .select({
      loan: instalments.loan,
      oldestDue: sql<string>`min(${instalments.dueDate})`.as('oldest_due'),
      overdueAmount: sql<number>`sum(${instalments.remaining})::bigint`.as('overdue_amount'),
      lateFee: sql<number>`sum(${instalments.lateFeeDue} - ${instalments.lateFeePaid})::bigint`.as('late_fee'),
      instalments: sql<number>`count(*)::bigint`.as('instalment_count'),
    })
    .from(instalments)
    .where(base)
    .groupBy(instalments.loan)
    .having(having.length ? and(...having) : undefined)
    .as('g');
  const page = await db
    .select({ loan: grouped.loan, oldestDue: sql<string>`${grouped.oldestDue}::text`, overdueAmount: grouped.overdueAmount, lateFee: grouped.lateFee, instalments: grouped.instalments })
    .from(grouped)
    .orderBy(asc(grouped.oldestDue), asc(grouped.loan))
    .limit(opts.limit)
    .offset((opts.page - 1) * opts.limit);
  const [summary] = await db.select({ total: countAll, amount: sql<number>`coalesce(sum(${grouped.overdueAmount}), 0)::bigint` }).from(grouped);

  const loanRows: Array<Record<string, any>> = page.length ? await db.select().from(loans).where(inArray(loans._id, page.map((p) => p.loan))) : [];
  await populate(loanRows, 'borrower', borrowers, ['fullName', 'borrowerId', 'mobile']);
  await populate(loanRows, 'assignedStaff', users, ['name']);
  const byId = new Map(loanRows.map((l) => [l._id, l]));
  const items = page.map((i) => {
    const l = byId.get(i.loan);
    const days = diffDays(i.oldestDue, t);
    return { loan: { _id: l?._id, loanId: l?.loanId, emiAmount: l?.emiAmount, frequency: l?.frequency, outstandingTotal: l?.outstandingTotal }, borrower: l?.borrower, staff: l?.assignedStaff, oldestDue: i.oldestDue, overdueDays: days, bucket: overdueBucket(days), overdueAmount: i.overdueAmount, lateFee: i.lateFee, overdueInstalments: i.instalments, pendingAmount: l?.outstandingTotal };
  });

  // bucket counts for the filter chips (unpaged, unfiltered by bucket)
  const all = await db.select({ oldestDue, amount: sumOf(instalments.remaining) }).from(instalments).where(base).groupBy(instalments.loan);
  const buckets: Record<string, { count: number; amount: number }> = { '1-7': { count: 0, amount: 0 }, '8-15': { count: 0, amount: 0 }, '16-30': { count: 0, amount: 0 }, '30+': { count: 0, amount: 0 } };
  for (const a of all) {
    const b = overdueBucket(diffDays(a.oldestDue, t));
    if (b) {
      buckets[b].count++;
      buckets[b].amount += a.amount;
    }
  }
  return { items, page: opts.page, limit: opts.limit, total: summary.total, totalAmount: summary.amount, buckets, asOf: t };
}

export async function staffNames() {
  return db.select({ _id: users._id, name: users.name, employeeCode: users.employeeCode, active: users.active }).from(users).where(eq(users.role, 'STAFF')).orderBy(asc(users.name));
}
