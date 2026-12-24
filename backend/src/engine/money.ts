/**
 * Money helpers.
 *
 * Every amount is an integer number of paise (1 rupee = 100 paise). Integers up
 * to 2^53 are exact in JavaScript, which covers amounts up to about
 * ₹90 lakh crore, so there is no floating-point drift in sums and comparisons.
 * Rate arithmetic (powers, divisions) uses decimal.js and is rounded back to
 * whole paise with ROUND_HALF_UP.
 */
import Decimal from 'decimal.js';

export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export type Paise = number;

export const MAX_PAISE = 1e15; // ₹10 lakh crore - a sanity ceiling for inputs

export function assertPaise(v: number, name = 'amount'): asserts v is Paise {
  if (!Number.isSafeInteger(v)) throw new RangeError(`${name} must be an integer number of paise`);
}

/** Convert rupees (number or numeric string, max 2 decimals) to paise exactly. */
export function rupeesToPaise(rupees: number | string): Paise {
  const dec = new D(rupees);
  if (!dec.isFinite()) throw new RangeError('Invalid rupee amount');
  if (dec.decimalPlaces() > 2) throw new RangeError('Rupee amounts may have at most 2 decimal places');
  return dec.times(100).toNumber();
}

export function paiseToRupees(p: Paise): number {
  return new D(p).div(100).toNumber();
}

/** Round a decimal paise value to a whole unit (1 = paise, 100 = whole rupee). */
export function roundToUnit(value: Dec, unit: number = 1): Paise {
  return value.div(unit).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).times(unit).toNumber();
}

export function sum(values: Paise[]): Paise {
  return values.reduce((a, b) => a + b, 0);
}

/** Format paise as Indian rupees, e.g. 12345678 -> "₹1,23,456.78". */
export function formatINR(p: Paise): string {
  const negative = p < 0;
  const abs = Math.abs(p);
  const rupees = Math.floor(abs / 100);
  const paise = abs % 100;
  const s = String(rupees);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${negative ? '-' : ''}₹${grouped}.${String(paise).padStart(2, '0')}`;
}
