# Production deployment

## Backend

Requirements:
- Node.js 20+.
- A PostgreSQL 15+ database: a **Supabase** project (see [SUPABASE.md](SUPABASE.md)) or any managed Postgres.

The server applies pending migrations on startup. To control that instead, set `DB_MIGRATE_ON_START=false` and run `node dist/src/migrate.js` (`npm run db:migrate:prod`) as a deploy step.

```bash
cd backend
npm ci
npm run build                     # compiles to dist/
NODE_ENV=production node dist/src/server.js
```

Set these environment variables (see [backend/.env.example](../backend/.env.example)):

| Variable | Production value |
| --- | --- |
| `NODE_ENV` | `production` (the server refuses to start without a strong `JWT_SECRET`) |
| `DATABASE_URL` | Supabase *Session pooler* string, e.g. `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres` |
| `DATABASE_SSL` / `DATABASE_CA_CERT` | `auto` (encrypted) / path to Supabase's CA certificate for full verification |
| `JWT_SECRET` | 48+ random bytes: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `JWT_EXPIRES_IN` | `12h` (shorter for stricter security) |
| `CORS_ORIGINS` | your web origins, or `*` if only the mobile app calls the API |
| `TRUST_PROXY` | `true` behind Nginx / a load balancer (correct client IPs for rate limiting and audit) |
| `BUSINESS_TIMEZONE` | `Asia/Kolkata` |
| `BCRYPT_ROUNDS` | `12` |
| `PUSH_ENABLED` / `EXPO_ACCESS_TOKEN` | `true` / token if Expo "enhanced push security" is on |
| `JOBS_ENABLED` | `true` on **exactly one** instance (overdue refresh, reminders, push receipts) |

Create the first admin with `SEED_ADMIN_EMAIL=… SEED_ADMIN_PASSWORD=… npm run seed`
(run the compiled seed with `node dist/src/seed.js`), or through the app's
first-run sign-up.

### Process manager / container

**PM2:** `pm2 start dist/src/server.js --name loanledger-api -i 1 && pm2 save`

**Docker (example):**

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY backend/package*.json ./
RUN npm ci
COPY backend/ .
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "dist/src/server.js"]
```

### HTTPS

Terminate TLS in front of the API (Nginx, Caddy, a cloud load balancer) and
publish `https://api.yourdomain.in/api/v1`. Build the app with that URL in
`EXPO_PUBLIC_API_URL`. Production builds block cleartext HTTP.

Minimal Nginx site:

```nginx
server {
  listen 443 ssl http2;
  server_name api.yourdomain.in;
  # ssl_certificate ... (e.g. from certbot)
  client_max_body_size 1m;
  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Host $host;
  }
}
```

## Security checklist

- [ ] Strong `JWT_SECRET`, never committed (`.env` is git-ignored).
- [ ] Database password strong and only in the server's environment. Supabase: `loanledger` schema not added to the API's exposed schemas, and no RLS policies added (row level security stays on with no policies).
- [ ] HTTPS only; `TRUST_PROXY=true` behind the proxy.
- [ ] Rate limits reviewed (`RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`).
- [ ] Only one instance with `JOBS_ENABLED=true`.
- [ ] Seed admin password changed after first sign-in.
- [ ] Backups configured (below), restore tested.
- [ ] Logs shipped somewhere durable. Error responses are generic, so details exist only in server logs.

## Backups

Payments and audit logs are the legal record.
- **Supabase backups:** use Supabase's daily backups or point-in-time recovery.
- **Independent copy:** also schedule a daily copy that you keep off-site:

  ```bash
  pg_dump "$DATABASE_URL" --schema=loanledger --format=custom -f loanledger-$(date +%F).dump
  ```

- **Restore tests:** run `pg_restore` against a scratch database periodically.

## Upgrades

- The API is versioned under `/api/v1`. Add `/api/v2` for breaking changes so older app builds keep working.
- Schema changes ship as new numbered files in `backend/migrations/` (never edit an applied one); they run on startup or with `npm run db:migrate`.
- Changing calculation defaults or the late-fee policy in settings never rewrites existing schedules.
