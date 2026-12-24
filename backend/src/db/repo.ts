import { getTableColumns, inArray, sql, SQL } from 'drizzle-orm';
import type { PgTable, PgColumn } from 'drizzle-orm/pg-core';
import { Exec, db } from './client';
import { counters, users, InstalmentRow } from './schema';
import type { InstalmentState } from '../engine';

export * from './schema';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

/** Atomically allocate the next number in a named sequence (inside the caller's transaction). */
export async function nextSequence(name: string, ex: Exec = db): Promise<number> {
  const [row] = await ex
    .insert(counters)
    .values({ name, seq: 1 })
    .onConflictDoUpdate({ target: counters.name, set: { seq: sql`${counters.seq} + 1` } })
    .returning({ seq: counters.seq });
  return row.seq;
}

export async function nextCode(prefix: string, width = 6, ex: Exec = db, yearly = false): Promise<string> {
  const year = new Date().getFullYear();
  const key = yearly ? `${prefix}-${year}` : prefix;
  const n = await nextSequence(key, ex);
  return yearly ? `${prefix}-${year}-${String(n).padStart(width, '0')}` : `${prefix}-${String(n).padStart(width, '0')}`;
}

/** Every user column except the password hash: use for anything that leaves the server. */
const { passwordHash: _omit, ...publicUserCols } = getTableColumns(users);
export const publicUserColumns = publicUserCols;

/** `%term%` for ILIKE, with the user's own % and _ treated literally. */
export function likeTerm(s: string): string {
  return `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Sum of a bigint column as a number (0 when there are no rows). */
export function sumOf(col: PgColumn | SQL): SQL<number> {
  return sql<number>`coalesce(sum(${col}), 0)::bigint`;
}
export function sumIf(cond: SQL, col: PgColumn | SQL): SQL<number> {
  return sql<number>`coalesce(sum(case when ${cond} then ${col} else 0 end), 0)::bigint`;
}
export function countIf(cond: SQL): SQL<number> {
  return sql<number>`count(*) filter (where ${cond})::bigint`;
}
export const countAll = sql<number>`count(*)::bigint`;

/**
 * Replace an id field on each row with a small object from another table,
 * like Mongoose's populate: `{ _id, ...cols }`, or null if the row is missing.
 */
export async function populate<T extends Record<string, unknown>>(
  rows: T[],
  field: keyof T & string,
  table: PgTable & { _id: PgColumn },
  cols: string[],
  ex: Exec = db,
): Promise<void> {
  const ids = [...new Set(rows.map((r) => r[field] as unknown).filter(isUuid))];
  if (ids.length === 0) return;
  const all = getTableColumns(table) as Record<string, PgColumn>;
  const selection: Record<string, PgColumn> = { _id: table._id };
  for (const c of cols) {
    if (c === 'passwordHash') continue;
    if (!all[c]) throw new Error(`populate: unknown column ${c}`);
    selection[c] = all[c];
  }
  const found = (await ex.select(selection).from(table as never).where(inArray(table._id, ids))) as Array<Record<string, unknown>>;
  const byId = new Map(found.map((f) => [String(f._id), f]));
  for (const r of rows) {
    const v: unknown = r[field];
    if (isUuid(v)) (r as Record<string, unknown>)[field] = byId.get(v) ?? null;
  }
}

/** Id of a field that may hold an id string or a populated object. */
export function refId(v: unknown): string | undefined {
  if (!v) return undefined;
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && '_id' in (v as object)) return String((v as { _id: unknown })._id);
  return undefined;
}

export function toState(i: Pick<InstalmentRow, '_id' | 'number' | 'dueDate' | 'principalDue' | 'interestDue' | 'lateFeeDue' | 'principalPaid' | 'interestPaid' | 'lateFeePaid' | 'principalWaived' | 'interestWaived' | 'lateFeeWaived' | 'cancelled'>): InstalmentState {
  return {
    id: String(i._id),
    number: i.number,
    dueDate: i.dueDate,
    principalDue: i.principalDue,
    interestDue: i.interestDue,
    lateFeeDue: i.lateFeeDue ?? 0,
    principalPaid: i.principalPaid ?? 0,
    interestPaid: i.interestPaid ?? 0,
    lateFeePaid: i.lateFeePaid ?? 0,
    principalWaived: i.principalWaived ?? 0,
    interestWaived: i.interestWaived ?? 0,
    lateFeeWaived: i.lateFeeWaived ?? 0,
    cancelled: i.cancelled ?? false,
  };
}

/** Columns of `row` whose values differ from `before` (dates and JSON compared by value). */
export function changedFields<T extends Record<string, unknown>>(before: T, row: T, keys: Array<keyof T>): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) {
    const a = before[k];
    const b = row[k];
    const same = a instanceof Date || b instanceof Date ? String((a as Date)?.getTime?.()) === String((b as Date)?.getTime?.()) : JSON.stringify(a) === JSON.stringify(b);
    if (!same) out[k] = b;
  }
  return out;
}
