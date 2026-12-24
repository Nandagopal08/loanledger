/**
 * LoanLedger EMI engine - pure functions, no database or framework imports.
 *
 * Conventions (documented in docs/EMI_ENGINE.md):
 *
 *  - Amounts are integer paise; rates are annual percentages (24 = 24% p.a.).
 *  - Number of instalments = number of whole frequency periods that fit in the
 *    loan term, counted from the loan start date on the calendar
 *    (e.g. 1 year monthly = 12; 1 year daily = 365 or 366; 6 months weekly = 26).
 *  - Due dates step from the first EMI date: +1/+7/+15 calendar days for
 *    daily/weekly/15-day, anchored calendar months for monthly (day of month is
 *    preserved, clamped at month end), anchored calendar years for yearly
 *    (29 Feb -> 28 Feb in non-leap years).
 *  - FLAT: total interest = P x R x term-in-years, where term-in-years is
 *    years, months/12, (weeks x 7)/365 or days/365. EMI = (P + I) / n.
 *  - REDUCING: periodic rate per day-count convention (see DayCountConvention).
 *    EMI = P / sum_k prod_{j<=k} 1/(1+r_j), which equals the textbook
 *    P r (1+r)^n / ((1+r)^n - 1) when all periods have the same rate.
 *  - Interest per instalment is rounded to the paise (half-up). The EMI is
 *    rounded to the configured unit; the last instalment absorbs all rounding
 *    so that principal repaid equals P exactly and the closing balance is 0.
 */
import { D, Dec, Paise, assertPaise, roundToUnit, sum, MAX_PAISE } from './money';
import {
  ISODate,
  addDays,
  addMonthsAnchored,
  addYearsAnchored,
  diffDays,
  parseISODate,
  daysInYear,
  formatISODate,
  compareDates,
} from './dates';

export const FREQUENCIES = ['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'YEARLY'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const INTEREST_TYPES = ['FLAT', 'REDUCING'] as const;
export type InterestType = (typeof INTEREST_TYPES)[number];

export const DURATION_UNITS = ['DAYS', 'WEEKS', 'MONTHS', 'YEARS'] as const;
export type DurationUnit = (typeof DURATION_UNITS)[number];

/**
 * NOMINAL : r = R / periods-per-year (365, 365/7, 365/15, 12, 1). Equal rate
 *           every period; the classic bank EMI formula.
 * ACT_365 : r_k = R x actual days in period / 365 (Actual/365 Fixed).
 * ACT_ACT : r_k = R x sum over calendar years of (days in that year / 365 or 366),
 *           so periods spanning 29 Feb or a leap year accrue at the leap rate.
 */
export const DAY_COUNT_CONVENTIONS = ['NOMINAL', 'ACT_365', 'ACT_ACT'] as const;
export type DayCountConvention = (typeof DAY_COUNT_CONVENTIONS)[number];

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  DAILY: 'Daily',
  WEEKLY: 'Weekly',
  FORTNIGHTLY: 'Every 15 days',
  MONTHLY: 'Monthly',
  YEARLY: 'Yearly',
};

export interface LoanTermsInput {
  principal: Paise;
  annualRatePercent: number;
  interestType: InterestType;
  frequency: Frequency;
  duration: number;
  durationUnit: DurationUnit;
  startDate: ISODate;
  firstEmiDate?: ISODate | null;
  processingFee?: Paise;
  dayCount?: DayCountConvention;
  /** 1 = round EMI to the paise, 100 = to the whole rupee. */
  roundingUnit?: 1 | 100;
}

export interface ScheduleRow {
  number: number;
  dueDate: ISODate;
  days: number;
  openingBalance: Paise;
  principal: Paise;
  interest: Paise;
  emi: Paise;
  closingBalance: Paise;
}

export interface EmiResult {
  emi: Paise;
  lastEmi: Paise;
  numberOfInstalments: number;
  totalPrincipal: Paise;
  totalInterest: Paise;
  totalRepayment: Paise;
  processingFee: Paise;
  netDisbursement: Paise;
  startDate: ISODate;
  firstPaymentDate: ISODate;
  lastPaymentDate: ISODate;
  maturityDate: ISODate;
  termYears: number;
  dayCount: DayCountConvention;
  convention: string;
  schedule: ScheduleRow[];
}

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}

const MAX_INSTALMENTS = 3660; // 10 years of daily instalments

/** Step one frequency period from an anchor, k times. */
export function stepDate(anchor: ISODate, frequency: Frequency, k: number): ISODate {
  switch (frequency) {
    case 'DAILY':
      return addDays(anchor, k);
    case 'WEEKLY':
      return addDays(anchor, 7 * k);
    case 'FORTNIGHTLY':
      return addDays(anchor, 15 * k);
    case 'MONTHLY':
      return addMonthsAnchored(anchor, k);
    case 'YEARLY':
      return addYearsAnchored(anchor, k);
  }
}

/** The date the loan term ends: start + duration on the calendar. */
export function termEndDate(start: ISODate, duration: number, unit: DurationUnit): ISODate {
  switch (unit) {
    case 'DAYS':
      return addDays(start, duration);
    case 'WEEKS':
      return addDays(start, duration * 7);
    case 'MONTHS':
      return addMonthsAnchored(start, duration);
    case 'YEARS':
      return addYearsAnchored(start, duration);
  }
}

export function termInYears(duration: number, unit: DurationUnit): Dec {
  switch (unit) {
    case 'DAYS':
      return new D(duration).div(365);
    case 'WEEKS':
      return new D(duration).times(7).div(365);
    case 'MONTHS':
      return new D(duration).div(12);
    case 'YEARS':
      return new D(duration);
  }
}

export function countInstalments(start: ISODate, frequency: Frequency, duration: number, unit: DurationUnit): number {
  const end = termEndDate(start, duration, unit);
  let n = 0;
  while (compareDates(stepDate(start, frequency, n + 1), end) <= 0) {
    n += 1;
    if (n > MAX_INSTALMENTS) throw new EngineError(`Loan would have more than ${MAX_INSTALMENTS} instalments`);
  }
  if (n === 0) throw new EngineError('Loan duration is shorter than one EMI period');
  return n;
}

export function defaultFirstEmiDate(start: ISODate, frequency: Frequency): ISODate {
  return stepDate(start, frequency, 1);
}

export function generateDueDates(firstEmiDate: ISODate, frequency: Frequency, n: number): ISODate[] {
  return Array.from({ length: n }, (_, k) => stepDate(firstEmiDate, frequency, k));
}

const PERIODS_PER_YEAR: Record<Frequency, Dec> = {
  DAILY: new D(365),
  WEEKLY: new D(365).div(7),
  FORTNIGHTLY: new D(365).div(15),
  MONTHLY: new D(12),
  YEARLY: new D(1),
};

/** Year fraction between two dates under ACT/ACT (split at 1 January). */
function actActFraction(from: ISODate, to: ISODate): Dec {
  let total = new D(0);
  let cursor = from;
  while (compareDates(cursor, to) < 0) {
    const { y } = parseISODate(cursor);
    const nextYear = formatISODate(y + 1, 1, 1);
    const segEnd = compareDates(nextYear, to) < 0 ? nextYear : to;
    total = total.plus(new D(diffDays(cursor, segEnd)).div(daysInYear(y)));
    cursor = segEnd;
  }
  return total;
}

export function periodicRate(
  annualRatePercent: number,
  frequency: Frequency,
  convention: DayCountConvention,
  from: ISODate,
  to: ISODate,
): Dec {
  const annual = new D(annualRatePercent).div(100);
  switch (convention) {
    case 'NOMINAL':
      return annual.div(PERIODS_PER_YEAR[frequency]);
    case 'ACT_365':
      return annual.times(diffDays(from, to)).div(365);
    case 'ACT_ACT':
      return annual.times(actActFraction(from, to));
  }
}

export function describeConvention(interestType: InterestType, dc: DayCountConvention): string {
  if (interestType === 'FLAT') {
    return 'Flat: interest = principal x annual rate x term in years (months/12, weeks x 7/365, days/365), spread equally over all instalments.';
  }
  switch (dc) {
    case 'NOMINAL':
      return 'Reducing balance, nominal periodic rate: annual rate / 12 (monthly), / 1 (yearly), x 15/365 (15-day), x 7/365 (weekly), / 365 (daily).';
    case 'ACT_365':
      return 'Reducing balance, Actual/365 Fixed: each period accrues annual rate x actual days / 365.';
    case 'ACT_ACT':
      return 'Reducing balance, Actual/Actual: each period accrues annual rate x days / 365, or / 366 for days falling in a leap year.';
  }
}

export function validateTerms(t: LoanTermsInput): void {
  assertPaise(t.principal, 'principal');
  if (t.principal <= 0) throw new EngineError('Principal must be greater than zero');
  if (t.principal > MAX_PAISE) throw new EngineError('Principal is too large');
  if (!Number.isFinite(t.annualRatePercent) || t.annualRatePercent < 0 || t.annualRatePercent > 200) {
    throw new EngineError('Annual interest rate must be between 0 and 200 percent');
  }
  if (!INTEREST_TYPES.includes(t.interestType)) throw new EngineError('Invalid interest type');
  if (!FREQUENCIES.includes(t.frequency)) throw new EngineError('Invalid EMI frequency');
  if (!DURATION_UNITS.includes(t.durationUnit)) throw new EngineError('Invalid duration unit');
  if (!Number.isInteger(t.duration) || t.duration <= 0) throw new EngineError('Duration must be a positive whole number');
  parseISODate(t.startDate);
  if (t.firstEmiDate) {
    parseISODate(t.firstEmiDate);
    if (compareDates(t.firstEmiDate, t.startDate) <= 0) {
      throw new EngineError('First EMI date must be after the loan start date');
    }
  }
  if (t.processingFee !== undefined) {
    assertPaise(t.processingFee, 'processingFee');
    if (t.processingFee < 0 || t.processingFee >= t.principal) {
      throw new EngineError('Processing fee must be at least zero and less than the principal');
    }
  }
}

/** Calculate EMI and the full repayment schedule for a set of loan terms. */
export function calculateLoan(input: LoanTermsInput): EmiResult {
  validateTerms(input);
  const dayCount: DayCountConvention = input.dayCount ?? 'NOMINAL';
  const unit = input.roundingUnit ?? 1;
  const P = input.principal;
  const n = countInstalments(input.startDate, input.frequency, input.duration, input.durationUnit);
  const firstEmi = input.firstEmiDate || defaultFirstEmiDate(input.startDate, input.frequency);
  const dueDates = generateDueDates(firstEmi, input.frequency, n);
  const periodStarts = [input.startDate, ...dueDates.slice(0, -1)];
  const years = termInYears(input.duration, input.durationUnit);

  const rows: ScheduleRow[] = [];
  let emi: Paise;

  if (input.interestType === 'FLAT') {
    const totalInterest = roundToUnit(new D(P).times(input.annualRatePercent).div(100).times(years));
    emi = roundToUnit(new D(P + totalInterest).div(n), unit);
    const interestPer = roundToUnit(new D(totalInterest).div(n));
    let balance = P;
    let interestSoFar = 0;
    for (let k = 0; k < n; k++) {
      const last = k === n - 1;
      const interest = last ? totalInterest - interestSoFar : Math.min(interestPer, totalInterest - interestSoFar);
      let principal = last ? balance : Math.min(emi - interest, balance);
      if (principal < 0) principal = 0;
      rows.push({
        number: k + 1,
        dueDate: dueDates[k],
        days: diffDays(periodStarts[k], dueDates[k]),
        openingBalance: balance,
        principal,
        interest,
        emi: principal + interest,
        closingBalance: balance - principal,
      });
      balance -= principal;
      interestSoFar += interest;
    }
  } else {
    const rates = dueDates.map((due, k) =>
      periodicRate(input.annualRatePercent, input.frequency, dayCount, periodStarts[k], due),
    );
    // EMI = P / sum_k prod_{j<=k} 1/(1+r_j)
    let discount = new D(1);
    let annuityFactor = new D(0);
    for (const r of rates) {
      discount = discount.div(new D(1).plus(r));
      annuityFactor = annuityFactor.plus(discount);
    }
    emi = roundToUnit(new D(P).div(annuityFactor), unit);
    let balance = P;
    for (let k = 0; k < n; k++) {
      const last = k === n - 1;
      const interest = roundToUnit(new D(balance).times(rates[k]));
      let principal = last ? balance : Math.min(Math.max(emi - interest, 0), balance);
      rows.push({
        number: k + 1,
        dueDate: dueDates[k],
        days: diffDays(periodStarts[k], dueDates[k]),
        openingBalance: balance,
        principal,
        interest,
        emi: principal + interest,
        closingBalance: balance - principal,
      });
      balance -= principal;
    }
  }

  const totalPrincipal = sum(rows.map((r) => r.principal));
  const totalInterest = sum(rows.map((r) => r.interest));
  if (totalPrincipal !== P || rows[rows.length - 1].closingBalance !== 0) {
    throw new EngineError('Internal error: schedule does not amortise to zero');
  }
  const fee = input.processingFee ?? 0;
  const last = rows[rows.length - 1];
  return {
    emi,
    lastEmi: last.emi,
    numberOfInstalments: n,
    totalPrincipal,
    totalInterest,
    totalRepayment: totalPrincipal + totalInterest,
    processingFee: fee,
    netDisbursement: P - fee,
    startDate: input.startDate,
    firstPaymentDate: rows[0].dueDate,
    lastPaymentDate: last.dueDate,
    maturityDate: last.dueDate,
    termYears: years.toDecimalPlaces(6).toNumber(),
    dayCount,
    convention: describeConvention(input.interestType, dayCount),
    schedule: rows,
  };
}
