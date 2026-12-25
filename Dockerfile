# LoanLedger production image: API + web admin panel (/admin) + APK download page.
# Works on any Docker host. Build from the repository root:  docker build -t loanledger .
# Secrets are NOT baked in: pass DATABASE_URL, JWT_SECRET, ... as environment variables.

# 1) Web admin panel: the Expo app exported for the browser.
FROM node:22-bookworm-slim AS web
WORKDIR /src/mobile
COPY mobile/package.json mobile/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY mobile/ ./
RUN EXPO_WEB_BASE_URL=/admin EXPO_PUBLIC_API_URL= npx expo export --platform web --output-dir /out/admin

# 2) API: compile TypeScript, then drop dev dependencies.
FROM node:22-bookworm-slim AS api
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/tsconfig.json ./
COPY backend/src ./src
COPY backend/tests ./tests
RUN npm run build && npm prune --omit=dev

# 3) Runtime.
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    ADMIN_WEB_DIR=/app/web/admin \
    APK_PATH=/app/web/LoanLedger.apk
WORKDIR /app/backend
COPY --from=api /app/backend/package.json ./
COPY --from=api /app/backend/node_modules ./node_modules
COPY --from=api /app/backend/dist ./dist
COPY backend/migrations ./migrations
COPY --from=web /out/admin /app/web/admin
USER node
# The server listens on 0.0.0.0:$PORT (default 4000).
CMD ["node", "dist/src/server.js"]
