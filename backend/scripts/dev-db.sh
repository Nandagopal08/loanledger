#!/usr/bin/env bash
# Start a local PostgreSQL server for LoanLedger development and tests.
# Production uses Supabase (set DATABASE_URL); this is only a local stand-in.
# Own data directory and port (54329) so it never touches another Postgres.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)/.data/pg"
PORT="${PG_DEV_PORT:-54329}"
if [ ! -f "$DIR/PG_VERSION" ]; then
  mkdir -p "$DIR"
  initdb -D "$DIR" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
  echo "Initialised a new local cluster in $DIR"
fi
if ! pg_ctl -D "$DIR" status >/dev/null 2>&1; then
  pg_ctl -D "$DIR" -l "$DIR/postgres.log" -o "-p $PORT -k /tmp -c listen_addresses=127.0.0.1" -w start >/dev/null
fi
for db in loanledger loanledger_test; do
  psql -h 127.0.0.1 -p "$PORT" -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 \
    || psql -h 127.0.0.1 -p "$PORT" -U postgres -qc "CREATE DATABASE $db"
done
echo "PostgreSQL running: postgres://postgres@127.0.0.1:$PORT/loanledger"
