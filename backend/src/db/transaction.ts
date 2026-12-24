import { db, Tx } from './client';

/** The underlying PostgreSQL error (drizzle wraps driver errors in DrizzleQueryError). */
export function pgError(e: unknown): { code?: string; constraint?: string; detail?: string; message?: string } | undefined {
  let cur = e as { code?: unknown; cause?: unknown } | undefined;
  for (let i = 0; i < 4 && cur; i++) {
    if (typeof cur.code === 'string' && /^[0-9A-Z]{5}$/.test(cur.code)) return cur as never;
    cur = cur.cause as typeof cur;
  }
  return undefined;
}

export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  const pe = pgError(e);
  return pe?.code === '23505' && (!constraint || pe.constraint === constraint);
}

const RETRYABLE = new Set(['40001', '40P01']); // serialization failure, deadlock

/**
 * Run fn inside one PostgreSQL transaction. Every write that changes money -
 * payment, instalment, loan balance, receipt, audit log - goes through here so
 * they commit or roll back together. Retried on serialization failures and
 * deadlocks.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await db.transaction(fn);
    } catch (e) {
      const code = pgError(e)?.code;
      if (i < attempts && code && RETRYABLE.has(code)) {
        await new Promise((r) => setTimeout(r, 20 * i + Math.random() * 30));
        continue;
      }
      throw e;
    }
  }
}
