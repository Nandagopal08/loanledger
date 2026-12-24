import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { env, backendRoot } from '../config/env';
import * as schema from './schema';

// int8 (counts, sums cast to bigint) -> number. Paise totals stay far below 2^53.
pg.types.setTypeParser(20, (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError(`Integer ${v} exceeds the safe range`);
  return n;
});
// numeric -> number (only rates and percentages use numeric)
pg.types.setTypeParser(1700, (v) => Number(v));
// date -> keep 'YYYY-MM-DD' as text; never convert business dates to JS Date
pg.types.setTypeParser(1082, (v) => v);

function sslConfig(url: string): pg.PoolConfig['ssl'] {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* not a URL: let pg parse it */
  }
  const local = ['localhost', '127.0.0.1', '::1', ''].includes(host);
  const mode = env.databaseSsl === 'auto' ? (local ? 'disable' : 'require') : env.databaseSsl;
  if (mode === 'disable') return false;
  if (env.databaseCaCert) return { ca: fs.readFileSync(env.databaseCaCert, 'utf8'), rejectUnauthorized: true };
  if (mode === 'verify') return { rejectUnauthorized: true };
  // 'require': encrypted, without certificate-chain verification (Supabase's pooler
  // uses its own CA; set DATABASE_CA_CERT to verify it).
  return { rejectUnauthorized: false };
}

/** sslmode in the URL would override the ssl object above, so it is removed here. */
function stripSslMode(url: string): string {
  try {
    const u = new URL(url);
    ['sslmode', 'sslrootcert', 'sslcert', 'sslkey'].forEach((k) => u.searchParams.delete(k));
    return u.toString();
  } catch {
    return url;
  }
}

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Anything that can run a query: the pool-backed db or an open transaction. */
export type Exec = Db | Tx;

let pool: pg.Pool | undefined;
let instance: Db | undefined;

export function connectDb(url = env.databaseUrl): Db {
  if (instance) return instance;
  pool = new pg.Pool({
    connectionString: stripSslMode(url),
    ssl: sslConfig(url),
    max: env.databasePoolMax,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    application_name: 'loanledger-api',
  });
  pool.on('error', (e) => console.error('[db] idle client error', e.message));
  instance = drizzle({ client: pool, schema, casing: 'snake_case' });
  return instance;
}

/** The shared database handle. connectDb() must have been called first. */
export const db = new Proxy({} as Db, {
  get(_t, prop) {
    if (!instance) throw new Error('Database not connected: call connectDb() first');
    const v = (instance as unknown as Record<string | symbol, unknown>)[prop];
    return typeof v === 'function' ? v.bind(instance) : v;
  },
});

export function getPool(): pg.Pool {
  if (!pool) throw new Error('Database not connected');
  return pool;
}

export async function disconnectDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
  instance = undefined;
}

export async function pingDb(): Promise<{ version: string; database: string }> {
  const r = await getPool().query<{ version: string; database: string }>('select version() as version, current_database() as database');
  return r.rows[0];
}

// ------------------------------------------------------------------ migrations

export function migrationsDir(): string {
  return path.join(backendRoot(), 'migrations');
}

/**
 * Apply every migrations/NNN_*.sql file not yet recorded in
 * loanledger.schema_migrations, each in its own transaction, in name order.
 * A transaction-scoped advisory lock stops two servers migrating at once
 * (and works through Supabase's pooler).
 */
export async function migrate(log = !env.isTest): Promise<string[]> {
  const files = fs
    .readdirSync(migrationsDir())
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  const client = await getPool().connect();
  const applied: string[] = [];
  try {
    await client.query('CREATE SCHEMA IF NOT EXISTS loanledger');
    await client.query('CREATE TABLE IF NOT EXISTS loanledger.schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    await client.query('ALTER TABLE loanledger.schema_migrations ENABLE ROW LEVEL SECURITY');
    for (const file of files) {
      await client.query('BEGIN');
      try {
        await client.query('SELECT pg_advisory_xact_lock(724_118_001)');
        const done = await client.query('SELECT 1 FROM loanledger.schema_migrations WHERE version = $1', [file]);
        if (done.rowCount) {
          await client.query('COMMIT');
          continue;
        }
        await client.query(fs.readFileSync(path.join(migrationsDir(), file), 'utf8'));
        await client.query('SET search_path TO DEFAULT');
        await client.query('INSERT INTO loanledger.schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
        if (log) console.log(`[db] applied migration ${file}`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    client.release();
  }
  return applied;
}

export async function pendingMigrations(): Promise<string[]> {
  const files = fs.readdirSync(migrationsDir()).filter((f) => /^\d+_.+\.sql$/.test(f));
  const r = await getPool()
    .query<{ version: string }>('SELECT version FROM loanledger.schema_migrations')
    .catch(() => ({ rows: [] as Array<{ version: string }> }));
  const done = new Set(r.rows.map((x) => x.version));
  return files.filter((f) => !done.has(f)).sort();
}
