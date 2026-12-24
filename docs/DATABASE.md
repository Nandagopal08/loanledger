# Database design (PostgreSQL / Supabase)

- **Schema (source of truth):** [backend/migrations/001_init.sql](../backend/migrations/001_init.sql): tables, constraints, indexes, triggers and row level security.
- **Query types:** [backend/src/db/schema.ts](../backend/src/db/schema.ts) (Drizzle ORM).
- **Hosting:** the database is hosted on Supabase. [SUPABASE.md](SUPABASE.md) explains how to connect it.
- **Local development:** `npm run db:dev` starts a local PostgreSQL on port 54329 instead.

Migrations are plain SQL files, applied in name order and recorded in `loanledger.schema_migrations`:
- automatically when the server starts (`DB_MIGRATE_ON_START=true`);
- or explicitly with `npm run db:migrate`.

A transaction-scoped advisory lock stops two servers migrating at the same time.

## Schema isolation and Supabase API exposure

All tables live in their own schema, `loanledger`. Supabase's auto-generated REST and GraphQL APIs only expose `public` by default.

Every table also has **row level security enabled with no policies**. The migration revokes all access for the `anon` and `authenticated` roles. Together these mean:
- Supabase's API keys can read nothing, even if someone later adds `loanledger` to the exposed schemas.
- Only the backend's direct database connection (the table owner) can see loan data.

The app does not use Supabase Auth. Users and sessions are managed by the backend (bcrypt + JWT + a server-side session table).

## Money representation

- **Money:** every amount is **integer paise** in a `BIGINT` column. CHECK constraints prevent negative values.
- **Conversion:** amounts become numbers in Node through a type parser that throws above 2^53. A paise total can never get near that.
- **Rates:** `NUMERIC(9,4)`, used only through `decimal.js`.
- **Business dates:** due dates and collection dates are `DATE` and never converted to a timezone. Instants are `TIMESTAMPTZ`.

## Tables

| Table | Purpose | Key columns | Notable constraints / indexes |
| --- | --- | --- | --- |
| `users` | admins and staff | `employee_code` (ADM-/STF-0001), `email`, `password_hash` (bcrypt, never selected for responses), `role`, `active`, `permissions` jsonb, `push_tokens` text[], `notification_prefs` jsonb | unique `employee_code`, unique lower-case `email`, `(role, active)`, GIN on `push_tokens` |
| `sessions` | one row per issued JWT | `user`, `jti`, `expires_at`, `revoked_at` | unique `jti`; expired rows purged by a job |
| `borrowers` | | `borrower_id` (BRW-000001), name, mobile(s), address, `id_document` jsonb `{docType,last4}`, `assigned_staff`, `active` | mobile/PIN format CHECKs, `last4` limited to 4 chars |
| `loans` | contract and running balances | `loan_id` (LN-YYYY-000001), `borrower`, terms, `emi_amount`, `status`, `schedule_version`, `outstanding_*`, `total_paid`, `interest_waived`, `overdue_amount` | enum CHECKs, non-negative balances, **DELETE blocked by trigger** |
| `instalments` | the schedule | `loan`, `schedule_version`, `number`, `due_date`, `principal_due`, `interest_due`, `late_fee_due`, `*_paid`, `*_waived`, `amount_paid`, `remaining`, `status`, `cancelled` | unique `(loan, schedule_version, number)`; CHECK paid + waived ≤ due for principal, interest and late fee; **DELETE blocked** |
| `payments` | immutable money-in records | `payment_id` (PAY-00000001), `idempotency_key`, `loan`, `amount`, `method`, `reference`, `type`, `received_by`, `allocations` jsonb, components, `previous_outstanding`, `current_outstanding`, `business_date`, `receipt` | unique `payment_id`, unique `idempotency_key`; CHECK components sum to amount; **UPDATE/DELETE blocked** |
| `receipts` | receipt with frozen snapshot | `receipt_number` (RCP-YYYY-000001), `payment`, `snapshot` jsonb | unique `receipt_number`, unique `payment`; **UPDATE/DELETE blocked** |
| `notifications` | in-app + push status | `user`, `type`, `title`, `body`, `data`, `read`, `dedupe_key`, `push` jsonb | unique `dedupe_key` (reminders fire once); index on `push->>'status'` |
| `audit_logs` | append-only trail | `actor`, `actor_name`, `actor_role`, `action`, `entity_type`, `entity_id`, `entity_code`, `summary`, `before`, `after`, `ip` | **UPDATE/DELETE blocked** |
| `app_settings` | singleton `key = 'global'` | `organisation`, `calculation`, `late_fee`, `loans`, `reminders` (jsonb sections) | unique `key` |
| `counters` | sequences for human-readable IDs | `name`, `seq` | allocated with `INSERT … ON CONFLICT DO UPDATE` inside the caller's transaction |

Primary keys are UUIDs (`gen_random_uuid()`). The API exposes them as `_id`.

Foreign keys connect every reference:
- borrower → staff;
- loan → borrower and staff;
- instalment → loan;
- payment ↔ receipt. Both rows are written in one transaction, so the payment → receipt key is `DEFERRABLE INITIALLY DEFERRED`.

## Integrity rules

- **Transactions:** every financial write runs in one PostgreSQL transaction. This covers schedule generation on approval, disbursement, payments, rescheduling, cancellation, the overdue and late-fee refresh, and reassignment. Transactions are retried automatically on serialisation failures and deadlocks.
- **Row locking:** every money-changing operation on a loan first runs `SELECT … FOR UPDATE` on the loan row. Concurrent payments on the same loan are therefore processed one after another, each seeing the previous one's result (covered by a test).
- **Idempotency:** a unique `idempotency_key` plus a re-check after the lock is granted. A double-tapped submit records exactly one payment.
- **Source of truth:** instalments. Loan totals are recomputed from them inside the same transaction, and tests assert `loan.outstanding_total = Σ instalment.remaining`.
- **No hard deletes of financial data,** enforced by the database:
  - Triggers reject UPDATE/DELETE on payments, receipts and audit logs, and DELETE on loans and instalments.
  - Borrowers and staff are deactivated instead of deleted.
  - Superseded instalments are flagged `cancelled`.
- **Minimal PII:** identity documents keep only the type and the last 4 characters. Password hashes and push tokens never appear in API responses.

## Backups

The payments and audit logs are the legal record, so back them up:
- **Supabase:** daily backups on paid plans, plus point-in-time recovery as an add-on.
- **Independent copy:** for a copy you control:

  ```bash
  pg_dump "$DATABASE_URL" --schema=loanledger --format=custom --file=loanledger-$(date +%F).dump
  ```

  Restore with `pg_restore --dbname "$TARGET_URL" loanledger-YYYY-MM-DD.dump`. Test a restore periodically.
