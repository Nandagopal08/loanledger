import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The backend folder (the one holding package.json), whether running from src/ or dist/. */
export function backendRoot(): string {
  let dir = __dirname;
  while (!fs.existsSync(path.join(dir, 'package.json')) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  return dir;
}

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

let jwtSecret = process.env.JWT_SECRET ?? '';
if (!jwtSecret || jwtSecret.length < 32) {
  if (isProd) {
    throw new Error('JWT_SECRET must be set to at least 32 characters in production');
  }
  // Dev/test fallback: random per process, so sessions do not survive a restart.
  jwtSecret = crypto.randomBytes(48).toString('hex');
  if (!isTest) console.warn('[env] JWT_SECRET not set - using a random secret for this process only');
}

export const env = {
  nodeEnv,
  isProd,
  isTest,
  port: Number(process.env.PORT ?? 4000),
  /** Supabase (or any PostgreSQL 15+) connection string. Default: the local dev server from `npm run db:dev`. */
  // Tests wipe tables, so they only ever use TEST_DATABASE_URL - never DATABASE_URL.
  databaseUrl: isTest
    ? process.env.TEST_DATABASE_URL || 'postgres://postgres@127.0.0.1:54329/loanledger_test'
    : process.env.DATABASE_URL || 'postgres://postgres@127.0.0.1:54329/loanledger',
  /** auto | disable | require | verify. auto = off for localhost, require (encrypted) otherwise. */
  databaseSsl: (process.env.DATABASE_SSL || 'auto').toLowerCase(),
  /** Path to the server CA certificate (Supabase: Project Settings > Database > SSL). Enables full verification. */
  databaseCaCert: process.env.DATABASE_CA_CERT || '',
  databasePoolMax: Number(process.env.DATABASE_POOL_MAX ?? 10),
  migrateOnStart: bool(process.env.DB_MIGRATE_ON_START, true),
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
  corsOrigins: (process.env.CORS_ORIGINS ?? '*').split(',').map((s) => s.trim()).filter(Boolean),
  businessTimeZone: process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata',
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX ?? 600),
  authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX ?? 20),
  expoAccessToken: process.env.EXPO_ACCESS_TOKEN ?? '',
  pushEnabled: bool(process.env.PUSH_ENABLED, !isTest),
  jobsEnabled: bool(process.env.JOBS_ENABLED, !isTest),
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? (isTest ? 4 : 12)),
  trustProxy: bool(process.env.TRUST_PROXY, false),
  apkPath: process.env.APK_PATH || path.join(backendRoot(), '..', 'dist', 'LoanLedger.apk'),
  /** Used when no APK file is on this server: /download links to (and /download/android redirects to) this URL, e.g. a GitHub Release asset. */
  apkUrl: process.env.APK_URL || '',
  adminWebDir: process.env.ADMIN_WEB_DIR || path.join(backendRoot(), '..', 'dist', 'admin'),
};
