# Connecting LoanLedger to Supabase

The backend stores everything in PostgreSQL, and Supabase is a hosted PostgreSQL. The mobile app never talks to Supabase directly: it calls the LoanLedger API, and only the API connects to the database. No Supabase keys go into the app.

```
Android app  ──HTTPS──▶  LoanLedger API (Node)  ──TLS──▶  Supabase Postgres
                         (business rules, auth)          (schema "loanledger")
```

## 1. Get the connection string

1. Open your project at supabase.com and click **Connect** at the top.
2. Choose **Session pooler**, and copy the URI:

   ```
   postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```

3. Replace `[YOUR-PASSWORD]` with your database password. If you've forgotten it, reset it under **Project Settings → Database**. If the password contains special characters such as `@ : / ? #`, URL-encode them (for example `@` becomes `%40`).

Which connection type to use:

| Option | Use it? |
| --- | --- |
| **Session pooler** (port 5432 on `pooler.supabase.com`) | **Yes.** Works over IPv4 and suits a long-running server |
| Direct connection (`db.<ref>.supabase.co:5432`) | Yes, but only if your network or host supports IPv6 (or you bought the IPv4 add-on) |
| Transaction pooler (port 6543) | Not recommended for this server: it is meant for serverless functions |

## 2. Put it in `backend/.env`

```bash
DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
DATABASE_SSL=auto            # encrypted automatically for any non-local host
```

`.env` is git-ignored. Never commit it, and never put this string in the mobile app.

**Optional:** full certificate verification.
1. Download the CA certificate from **Project Settings → Database → SSL Configuration**.
2. Set `DATABASE_CA_CERT=/path/to/prod-ca-2021.crt` in `.env`.

Without it, the connection is still encrypted, but the server certificate is not checked against a CA.

## 3. Create the tables

```bash
cd backend
npm run db:migrate           # creates schema "loanledger" with all tables, constraints, triggers, RLS
npm run seed                 # creates the admin from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD
npm run seed -- --demo       # optional sample staff, borrowers and loans
npm run dev                  # or: npm run build && npm start
```

The server also applies pending migrations when it starts (`DB_MIGRATE_ON_START=true`).

Check the connection with `curl http://localhost:4000/health`. A working connection returns `"database":"ok"`, and the server log shows `[db] connected to postgres`.

To view the data in Supabase:
1. Open **Table Editor**.
2. Pick the **loanledger** schema from the schema dropdown.

## Security notes

- **Isolated schema.** The tables live in `loanledger`, not `public`, so they are not part of Supabase's auto-generated REST and GraphQL APIs.
- **Locked down.** Row level security is on for every table with no policies, and `anon` and `authenticated` have no grants. Even if the schema were exposed, the `anon` key could read nothing.
- **Don't open it up.** Don't add `loanledger` to **API settings → Exposed schemas**, and don't add RLS policies. The app is designed to reach the data only through the LoanLedger API, which enforces roles, staff scoping and audit logging.
- **Separate admin user (optional).** The default `postgres` user owns the tables. If you want a separate least-privilege user for the app, see the Supabase docs on custom roles. That user must own the tables, or be granted access and exempted from RLS.
- **Backups.** Supabase takes daily backups on paid plans. See [DATABASE.md](DATABASE.md#backups) for an independent `pg_dump`.

## Moving existing local data

Data from the earlier MongoDB version is not copied automatically. It was development data only: demo loans and one test payment.

To move data from the local Postgres dev database to Supabase, run:

```bash
pg_dump "postgres://postgres@127.0.0.1:54329/loanledger" --schema=loanledger --data-only \
  --exclude-table-data=loanledger.schema_migrations --format=custom -f local.dump
npm run db:migrate                       # with DATABASE_URL pointing at Supabase
pg_restore --data-only --single-transaction --dbname "$DATABASE_URL" local.dump
```

`pg_dump` warns about circular foreign keys (users ↔ users, payments ↔ receipts). That's expected: `--single-transaction` lets the deferred link be checked once, at commit. This procedure was tested against a fresh database. The immutability triggers only block UPDATE and DELETE, so they don't interfere with a restore. A fresh Supabase project with `npm run seed` is usually simpler.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `getaddrinfo ENOTFOUND db.<ref>.supabase.co` or `ENETUNREACH` | That's the IPv6-only direct host. Use the **Session pooler** string instead |
| `password authentication failed` | Wrong password, or the username isn't `postgres.<project-ref>` (pooler) / `postgres` (direct) |
| `self-signed certificate in certificate chain` | You set `DATABASE_SSL=verify` without `DATABASE_CA_CERT`. Use `auto`/`require`, or provide the CA file |
| `Tenant or user not found` | Project reference or region in the pooler host is wrong. Copy the string again from **Connect** |
| `/health` shows `"database":"unreachable"` | Check that the project isn't paused (free projects pause after inactivity) |
