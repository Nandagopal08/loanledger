import request from 'supertest';
import bcrypt from 'bcryptjs';
import { and, asc, eq, sql, SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { connectDb, disconnectDb, migrate, getPool, db } from '../../src/db/client';
import { createApp } from '../../src/app';
import { users, loans, instalments, nextCode, countAll } from '../../src/db/repo';
import { env } from '../../src/config/env';

process.env.NODE_ENV = 'test';

export const app = createApp();

/**
 * Tests run against TEST_DATABASE_URL (default: the local dev server's
 * loanledger_test database, see `npm run db:dev`). Never DATABASE_URL.
 */
export async function startDb() {
  connectDb(env.databaseUrl);
  const { rows } = await getPool().query<{ db: string }>('select current_database() as db');
  if (!rows[0].db.endsWith('_test')) {
    throw new Error(`Refusing to run tests against database "${rows[0].db}": its name must end in _test`);
  }
  await migrate(false);
}

export async function stopDb() {
  await disconnectDb();
}

/** Empty every table (TRUNCATE bypasses the immutability triggers, which only block UPDATE/DELETE). */
export async function resetDb() {
  const { rows } = await getPool().query<{ t: string }>(
    "select tablename as t from pg_tables where schemaname = 'loanledger' and tablename <> 'schema_migrations'",
  );
  await getPool().query(`TRUNCATE ${rows.map((r) => `loanledger."${r.t}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

export async function makeUser(role: 'ADMIN' | 'STAFF', email: string, canCreateLoans = false) {
  await db.insert(users).values({
    employeeCode: await nextCode(role === 'ADMIN' ? 'ADM' : 'STF', 4),
    name: email.split('@')[0],
    email,
    role,
    permissions: { canCreateLoans: role === 'ADMIN' || canCreateLoans },
    passwordHash: await bcrypt.hash('Passw0rd!', 4),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'Passw0rd!' });
  return { token: res.body.token as string, user: res.body.user };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Direct database reads for assertions. */
export const dbq = {
  loan: async (id: string) => (await db.select().from(loans).where(eq(loans._id, id)))[0],
  instalments: (loanId: string, extra?: SQL) =>
    db.select().from(instalments).where(and(eq(instalments.loan, loanId), extra)).orderBy(asc(instalments.number), asc(instalments.scheduleVersion)),
  instalment: async (loanId: string, number: number) =>
    (await db.select().from(instalments).where(and(eq(instalments.loan, loanId), eq(instalments.number, number), eq(instalments.cancelled, false))))[0],
  count: async (table: PgTable, where?: SQL) => (await db.select({ n: countAll }).from(table).where(where))[0].n,
  raw: (q: string, params: unknown[] = []) => getPool().query(q, params),
  sql,
};
