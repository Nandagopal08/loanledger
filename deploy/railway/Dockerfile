# LoanLedger backend + web admin panel + APK download, for Railway (or any Docker host).
# Built from a staging folder made by scripts/deploy-railway.sh (no .env, no node_modules).

FROM node:22-bookworm-slim AS build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/tsconfig.json ./
COPY backend/src ./src
COPY backend/tests ./tests
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    ADMIN_WEB_DIR=/app/web/admin \
    APK_PATH=/app/web/LoanLedger.apk
WORKDIR /app/backend
COPY --from=build /app/backend/package.json ./
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/dist ./dist
COPY backend/migrations ./migrations
COPY web /app/web
USER node
# Railway sets PORT; the server listens on 0.0.0.0:$PORT.
CMD ["node", "dist/src/server.js"]
