#!/usr/bin/env bash
# Run LoanLedger publicly from this Mac: production server on port 4000 plus the
# ngrok tunnel at https://freely-laboring-plausible.ngrok-free.dev (set NGROK_DOMAIN to change it).
# Everyone's app works only while this is running and the Mac is awake and online.
# Stop with Ctrl+C (stops both).
set -euo pipefail
cd "$(dirname "$0")/.."
DOMAIN="${NGROK_DOMAIN:-freely-laboring-plausible.ngrok-free.dev}"
PORT="${PORT:-4000}"

command -v ngrok >/dev/null || { echo "ngrok is not installed: brew install ngrok"; exit 1; }
echo "Building the server..."
npm run build --silent

cleanup() { trap - INT TERM EXIT; kill "${SERVER_PID:-}" "${NGROK_PID:-}" 2>/dev/null || true; wait 2>/dev/null || true; echo "Stopped."; }
trap cleanup INT TERM EXIT

NODE_ENV=production TRUST_PROXY=true PORT="$PORT" node dist/src/server.js &
SERVER_PID=$!
for _ in $(seq 1 60); do curl -fs "http://localhost:$PORT/health" >/dev/null 2>&1 && break; sleep 1; done
ngrok http --url="$DOMAIN" "$PORT" --log=stdout --log-level=warn &
NGROK_PID=$!
echo
echo "LoanLedger is public at https://$DOMAIN"
echo "  App download:  https://$DOMAIN/download"
echo "  Admin panel:   https://$DOMAIN/admin"
echo "Keep this window open and the Mac awake (System Settings > Battery: prevent sleep)."
# Prevent idle sleep while running.
caffeinate -i -w "$SERVER_PID" &
wait "$SERVER_PID"
