/**
 * Calendar-date helpers for the EMI engine.
 *
 * All dates in the engine are plain calendar dates ("YYYY-MM-DD" strings) with
 * no time-of-day or timezone, so a due date never shifts because of the server
 * or device timezone. Arithmetic is done on UTC midnight internally.
 */

export type ISODate = string;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12
}

export function daysInYear(y: number): number {
  return isLeapYear(y) ? 366 : 365;
}

export function parseISODate(s: ISODate): { y: number; m: number; d: number } {
  const match = ISO_RE.exec(s);
  if (!match) throw new RangeError(`Invalid date "${s}", expected YYYY-MM-DD`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) {
    throw new RangeError(`Invalid calendar date "${s}"`);
  }
  return { y, m, d };
}

export function isValidISODate(s: unknown): s is ISODate {
  if (typeof s !== 'string') return false;
  try {
    parseISODate(s);
    return true;
  } catch {
    return false;
  }
}

export function formatISODate(y: number, m: number, d: number): ISODate {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function toEpochDay(s: ISODate): number {
  const { y, m, d } = parseISODate(s);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

function fromEpochDay(n: number): ISODate {
  const dt = new Date(n * 86_400_000);
  return formatISODate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(s: ISODate, days: number): ISODate {
  return fromEpochDay(toEpochDay(s) + days);
}

/** Whole days from a to b (positive when b is later). */
export function diffDays(a: ISODate, b: ISODate): number {
  return toEpochDay(b) - toEpochDay(a);
}

/**
 * Add calendar months while preserving the anchor's day of month.
 * When the target month is shorter, the day is clamped to the month end
 * (31 Jan + 1 month = 28/29 Feb; + 2 months = 31 Mar - the day does not drift).
 */
export function addMonthsAnchored(anchor: ISODate, months: number): ISODate {
  const { y, m, d } = parseISODate(anchor);
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  return formatISODate(ty, tm, Math.min(d, daysInMonth(ty, tm)));
}

/**
 * Add calendar years while preserving month and day.
 * 29 Feb falls back to 28 Feb in non-leap years and returns to 29 Feb in leap years.
 */
export function addYearsAnchored(anchor: ISODate, years: number): ISODate {
  const { y, m, d } = parseISODate(anchor);
  const ty = y + years;
  return formatISODate(ty, m, Math.min(d, daysInMonth(ty, m)));
}

export function compareDates(a: ISODate, b: ISODate): number {
  return a < b ? -1 : a > b ? 1 : 0; // ISO strings compare lexically
}

export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a >= b ? a : b;
}

/** Today's calendar date in the given IANA timezone (default India). */
export function todayInTz(timeZone = 'Asia/Kolkata', now: Date = new Date()): ISODate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts; // en-CA formats as YYYY-MM-DD
}
