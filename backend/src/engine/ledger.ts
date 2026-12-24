/**
 * Pure ledger logic: allocating payments to instalments, instalment status,
 * overdue ageing, late fees and early-settlement quotes.
 *
 * Allocation order (RBI-style "oldest dues first"): instalments in due order;
 * within an instalment late fee, then interest, then principal.
 */
import { D, Paise, roundToUnit, sum } from './money';
import { ISODate, diffDays, compareDates } from './dates';

export const INSTALMENT_STATUSES = ['PENDING', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'WAIVED', 'CANCELLED'] as const;
export type InstalmentStatus = (typeof INSTALMENT_STATUSES)[number];

export interface InstalmentState {
  id: string;
  number: number;
  dueDate: ISODate;
  principalDue: Paise;
  interestDue: Paise;
  lateFeeDue: Paise;
  principalPaid: Paise;
  interestPaid: Paise;
  lateFeePaid: Paise;
  principalWaived: Paise;
  interestWaived: Paise;
  lateFeeWaived: Paise;
  cancelled?: boolean;
}

export interface Allocation {
  id: string;
  number: number;
  lateFee: Paise;
  interest: Paise;
  principal: Paise;
  total: Paise;
}

export class LedgerError extends Error {
  constructor(
    public code: 'OVERPAYMENT' | 'INVALID_AMOUNT' | 'NOTHING_DUE' | 'UNDERPAYMENT',
    message: string,
  ) {
    super(message);
    this.name = 'LedgerError';
  }
}

export function remainingParts(i: InstalmentState) {
  return {
    lateFee: Math.max(0, i.lateFeeDue - i.lateFeePaid - i.lateFeeWaived),
    interest: Math.max(0, i.interestDue - i.interestPaid - i.interestWaived),
    principal: Math.max(0, i.principalDue - i.principalPaid - i.principalWaived),
  };
}

export function remaining(i: InstalmentState): Paise {
  if (i.cancelled) return 0;
  const r = remainingParts(i);
  return r.lateFee + r.interest + r.principal;
}

export function paidTotal(i: InstalmentState): Paise {
  return i.principalPaid + i.interestPaid + i.lateFeePaid;
}

export function instalmentStatus(i: InstalmentState, asOf: ISODate): InstalmentStatus {
  if (i.cancelled) return 'CANCELLED';
  const left = remaining(i);
  const waived = i.principalWaived + i.interestWaived + i.lateFeeWaived;
  if (left === 0) return paidTotal(i) === 0 && waived > 0 ? 'WAIVED' : 'PAID';
  if (compareDates(i.dueDate, asOf) < 0) return 'OVERDUE';
  return paidTotal(i) > 0 ? 'PARTIALLY_PAID' : 'PENDING';
}

export function overdueDays(i: InstalmentState, asOf: ISODate): number {
  if (remaining(i) === 0) return 0;
  return Math.max(0, diffDays(i.dueDate, asOf));
}

export type OverdueBucket = '1-7' | '8-15' | '16-30' | '30+';
export function overdueBucket(days: number): OverdueBucket | null {
  if (days <= 0) return null;
  if (days <= 7) return '1-7';
  if (days <= 15) return '8-15';
  if (days <= 30) return '16-30';
  return '30+';
}

function sorted(instalments: InstalmentState[]): InstalmentState[] {
  return [...instalments].filter((i) => !i.cancelled).sort((a, b) => a.number - b.number);
}

export function totalOutstanding(instalments: InstalmentState[]): Paise {
  return sum(instalments.map(remaining));
}

export function outstandingPrincipal(instalments: InstalmentState[]): Paise {
  return sum(instalments.filter((i) => !i.cancelled).map((i) => remainingParts(i).principal));
}

/** Amount due on or before asOf (what the borrower must pay to be current). */
export function amountDue(instalments: InstalmentState[], asOf: ISODate): Paise {
  return sum(instalments.filter((i) => compareDates(i.dueDate, asOf) <= 0).map(remaining));
}

/**
 * Split a payment across instalments, oldest first. Paying more than what is
 * currently due flows into future instalments (an advance payment). Paying more
 * than the whole outstanding balance is rejected.
 */
export function allocatePayment(instalments: InstalmentState[], amount: Paise): Allocation[] {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new LedgerError('INVALID_AMOUNT', 'Payment amount must be a positive amount in paise');
  }
  const outstanding = totalOutstanding(instalments);
  if (outstanding === 0) throw new LedgerError('NOTHING_DUE', 'This loan has no outstanding balance');
  if (amount > outstanding) {
    throw new LedgerError('OVERPAYMENT', `Payment exceeds the outstanding balance of ${outstanding} paise`);
  }
  let left = amount;
  const out: Allocation[] = [];
  for (const inst of sorted(instalments)) {
    if (left === 0) break;
    const r = remainingParts(inst);
    const lateFee = Math.min(left, r.lateFee);
    left -= lateFee;
    const interest = Math.min(left, r.interest);
    left -= interest;
    const principal = Math.min(left, r.principal);
    left -= principal;
    const total = lateFee + interest + principal;
    if (total > 0) out.push({ id: inst.id, number: inst.number, lateFee, interest, principal, total });
  }
  return out;
}

export function applyAllocation(inst: InstalmentState, a: Allocation): InstalmentState {
  return {
    ...inst,
    lateFeePaid: inst.lateFeePaid + a.lateFee,
    interestPaid: inst.interestPaid + a.interest,
    principalPaid: inst.principalPaid + a.principal,
  };
}

/**
 * Classify a payment for reporting, relative to what was due at the time:
 *  FULL_SETTLEMENT = clears the whole outstanding balance
 *  REGULAR         = exactly what is due now (or, when nothing is due, exactly the next instalment)
 *  PARTIAL         = less than that
 *  ADVANCE         = more than that, flowing into future instalments
 */
export function classifyPayment(
  instalments: InstalmentState[],
  amount: Paise,
  asOf: ISODate,
): 'FULL_SETTLEMENT' | 'ADVANCE' | 'REGULAR' | 'PARTIAL' {
  const outstanding = totalOutstanding(instalments);
  if (amount === outstanding) return 'FULL_SETTLEMENT';
  let target = amountDue(instalments, asOf);
  if (target === 0) {
    const next = sorted(instalments).find((i) => remaining(i) > 0);
    target = next ? remaining(next) : 0;
  }
  if (amount === target) return 'REGULAR';
  return amount < target ? 'PARTIAL' : 'ADVANCE';
}

export interface LateFeePolicy {
  enabled: boolean;
  type: 'FIXED' | 'PER_DAY' | 'PERCENT_OF_DUE';
  /** paise for FIXED/PER_DAY; percent (e.g. 2 = 2%) for PERCENT_OF_DUE */
  value: number;
  graceDays: number;
  /** cap per instalment in paise; 0 = no cap */
  maxPerInstalment: Paise;
}

export const DEFAULT_LATE_FEE_POLICY: LateFeePolicy = {
  enabled: false,
  type: 'FIXED',
  value: 0,
  graceDays: 0,
  maxPerInstalment: 0,
};

/**
 * The late fee an instalment should carry as of a date. Never decreases an
 * already-charged fee and never touches principal or interest: it is kept in
 * its own lateFeeDue field and disclosed separately.
 */
export function lateFeeFor(i: InstalmentState, asOf: ISODate, policy: LateFeePolicy): Paise {
  if (!policy.enabled || i.cancelled) return i.lateFeeDue;
  const r = remainingParts(i);
  const unpaidEmi = r.interest + r.principal;
  const days = Math.max(0, diffDays(i.dueDate, asOf)) - policy.graceDays;
  if (unpaidEmi === 0 || days <= 0) return i.lateFeeDue;
  let fee: Paise;
  switch (policy.type) {
    case 'FIXED':
      fee = Math.round(policy.value);
      break;
    case 'PER_DAY':
      fee = Math.round(policy.value) * days;
      break;
    case 'PERCENT_OF_DUE':
      fee = roundToUnit(new D(unpaidEmi).times(policy.value).div(100));
      break;
  }
  if (policy.maxPerInstalment > 0) fee = Math.min(fee, policy.maxPerInstalment);
  return Math.max(i.lateFeeDue, fee);
}

export interface SettlementLine {
  id: string;
  number: number;
  lateFee: Paise;
  interest: Paise;
  principal: Paise;
  interestWaived: Paise;
}

export interface SettlementQuote {
  asOf: ISODate;
  amount: Paise;
  principal: Paise;
  interest: Paise;
  lateFee: Paise;
  interestWaived: Paise;
  lines: SettlementLine[];
}

/**
 * Early-closure quote. Borrower pays: everything already due (including late
 * fees), all remaining principal, and interest accrued pro-rata on the
 * instalment period that is running on asOf. Interest of later instalments is
 * waived (recorded as interestWaived, never deleted).
 */
export function settlementQuote(instalments: InstalmentState[], asOf: ISODate, startDate: ISODate): SettlementQuote {
  const list = sorted(instalments);
  const lines: SettlementLine[] = [];
  let runningSeen = false;
  for (let idx = 0; idx < list.length; idx++) {
    const inst = list[idx];
    const r = remainingParts(inst);
    if (r.lateFee + r.interest + r.principal === 0) continue;
    if (compareDates(inst.dueDate, asOf) <= 0) {
      lines.push({ id: inst.id, number: inst.number, ...r, interestWaived: 0 });
      continue;
    }
    if (!runningSeen) {
      runningSeen = true;
      const periodStart = idx === 0 ? startDate : list[idx - 1].dueDate;
      const periodDays = Math.max(1, diffDays(periodStart, inst.dueDate));
      const elapsed = Math.min(periodDays, Math.max(0, diffDays(periodStart, asOf)));
      const accrued = roundToUnit(new D(inst.interestDue).times(elapsed).div(periodDays));
      const payInterest = Math.max(0, Math.min(r.interest, accrued - inst.interestPaid - inst.interestWaived));
      lines.push({
        id: inst.id,
        number: inst.number,
        lateFee: r.lateFee,
        interest: payInterest,
        principal: r.principal,
        interestWaived: r.interest - payInterest,
      });
      continue;
    }
    lines.push({ id: inst.id, number: inst.number, lateFee: r.lateFee, interest: 0, principal: r.principal, interestWaived: r.interest });
  }
  const principal = sum(lines.map((l) => l.principal));
  const interest = sum(lines.map((l) => l.interest));
  const lateFee = sum(lines.map((l) => l.lateFee));
  return {
    asOf,
    amount: principal + interest + lateFee,
    principal,
    interest,
    lateFee,
    interestWaived: sum(lines.map((l) => l.interestWaived)),
    lines,
  };
}
