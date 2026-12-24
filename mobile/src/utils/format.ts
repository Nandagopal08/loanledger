import type { Frequency, LoanStatus, InstalmentStatus, PaymentMethod } from '../api/types';

/** Paise -> "₹1,23,456.78" (Indian digit grouping). */
export function inr(paise: number | undefined | null, opts: { decimals?: boolean } = {}): string {
  const p = Math.round(paise ?? 0);
  const neg = p < 0;
  const abs = Math.abs(p);
  const rupees = Math.floor(abs / 100);
  const s = String(rupees);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  const dec = opts.decimals === false ? '' : `.${String(abs % 100).padStart(2, '0')}`;
  return `${neg ? '-' : ''}₹${grouped}${dec}`;
}

/** Compact for charts and tiles: ₹1.2L, ₹3.4Cr, ₹950 */
export function inrShort(paise: number): string {
  const r = (paise ?? 0) / 100;
  if (Math.abs(r) >= 1e7) return `₹${(r / 1e7).toFixed(2).replace(/\.?0+$/, '')}Cr`;
  if (Math.abs(r) >= 1e5) return `₹${(r / 1e5).toFixed(2).replace(/\.?0+$/, '')}L`;
  if (Math.abs(r) >= 1e3) return `₹${(r / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return `₹${Math.round(r)}`;
}

/** Paise -> plain rupee string for inputs ("1234.5" style, no grouping). */
export function paiseToInput(paise: number): string {
  const r = (paise / 100).toFixed(2);
  return r.endsWith('.00') ? r.slice(0, -3) : r;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(iso?: string | null): string {
  if (!iso) return '-';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export function fmtDateTime(d?: string | Date | null): string {
  if (!d) return '-';
  const dt = new Date(d);
  return `${dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}, ${dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
}

/** Local calendar date as YYYY-MM-DD. */
export function todayISO(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isoToDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const FREQ_LABEL: Record<Frequency, string> = {
  DAILY: 'Daily',
  WEEKLY: 'Weekly',
  FORTNIGHTLY: 'Every 15 days',
  MONTHLY: 'Monthly',
  YEARLY: 'Yearly',
};

export const LOAN_STATUS_LABEL: Record<LoanStatus, string> = {
  PENDING_APPROVAL: 'Pending approval',
  APPROVED: 'Approved',
  ACTIVE: 'Active',
  OVERDUE: 'Overdue',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export const INST_STATUS_LABEL: Record<InstalmentStatus, string> = {
  PENDING: 'Pending',
  PARTIALLY_PAID: 'Partially paid',
  PAID: 'Paid',
  OVERDUE: 'Overdue',
  WAIVED: 'Waived',
  CANCELLED: 'Superseded',
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  CHEQUE: 'Cheque',
  OTHER: 'Other',
};

export const PAYMENT_TYPE_LABEL: Record<string, string> = {
  REGULAR: 'Regular',
  PARTIAL: 'Partial',
  ADVANCE: 'Advance',
  FULL_SETTLEMENT: 'Full settlement',
};

/** Validates a rupee amount string: digits with up to 2 decimals. */
export function isRupeeAmount(s: string): boolean {
  return /^\d+(\.\d{1,2})?$/.test(s.trim()) && Number(s) > 0;
}

/** Rupee string -> paise, exactly (no float multiply). */
export function rupeesToPaise(s: string): number {
  const [i, f = ''] = s.trim().split('.');
  return Number(i) * 100 + Number((f + '00').slice(0, 2));
}

export function nameOf(v: unknown): string {
  if (v && typeof v === 'object' && 'name' in (v as object)) return String((v as { name: string }).name);
  if (v && typeof v === 'object' && 'fullName' in (v as object)) return String((v as { fullName: string }).fullName);
  return '';
}
