#!/usr/bin/env bash
# Deploy the LoanLedger backend (+ web admin panel + APK) to Railway.
# Uploads only a clean staging copy: backend source, migrations, dist/admin and
# dist/LoanLedger.apk. Never uploads .env files; secrets live in Railway variables.
# Usage:  deploy/railway/deploy.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STAGE="${TMPDIR:-/tmp}/loanledger-railway-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE/backend" "$STAGE/web"
cp "$ROOT/deploy/railway/Dockerfile" "$ROOT/deploy/railway/railway.json" "$STAGE/"
cp "$ROOT/backend/package.json" "$ROOT/backend/package-lock.json" "$ROOT/backend/tsconfig.json" "$STAGE/backend/"
cp -R "$ROOT/backend/src" "$ROOT/backend/tests" "$ROOT/backend/migrations" "$STAGE/backend/"
if [ -d "$ROOT/dist/admin" ]; then cp -R "$ROOT/dist/admin" "$STAGE/web/admin"; else echo "note: dist/admin missing (run: cd mobile && npm run build:web)"; fi
if [ -f "$ROOT/dist/LoanLedger.apk" ]; then cp "$ROOT/dist/LoanLedger.apk" "$STAGE/web/LoanLedger.apk"; fi
# Belt and braces: no env files or iCloud duplicates in the upload.
find "$STAGE" \( -name ".env*" -o -name "* 2" -o -name "* 2.*" \) -prune -exec rm -rf {} +
cd "$ROOT"
railway up "$STAGE" --ci "$@"
