import { Request } from 'express';
import { db, Exec } from '../db/client';
import { auditLogs } from '../db/schema';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string;
  entityCode?: string;
  summary?: string;
  before?: unknown;
  after?: unknown;
}

const SENSITIVE = new Set(['passwordHash', 'password', 'token', 'pushTokens']);

function clean(v: unknown): unknown {
  if (v === undefined || v === null || typeof v !== 'object') return v ?? null;
  const plain = JSON.parse(JSON.stringify(v));
  for (const k of Object.keys(plain)) if (SENSITIVE.has(k)) delete plain[k];
  return plain;
}

/** Field-level diff for edit histories. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (k === 'updatedAt' || SENSITIVE.has(k)) continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k];
      a[k] = after[k];
    }
  }
  return { before: b, after: a };
}

/** Append-only: nothing in the app (or the database, via trigger) updates or deletes audit rows. */
export async function audit(req: Request | null, entry: AuditEntry, ex: Exec = db): Promise<void> {
  await ex.insert(auditLogs).values({
    actor: req?.user?._id || null,
    actorName: req?.user?.name ?? 'system',
    actorRole: req?.user?.role ?? 'SYSTEM',
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    entityCode: entry.entityCode,
    summary: entry.summary,
    before: clean(entry.before),
    after: clean(entry.after),
    ip: req?.ip,
  });
}
