import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { rateLimit } from 'express-rate-limit';
import { env } from './config/env';
import { requireAuth, requireAdmin } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/error';
import authRoutes from './routes/auth';
import staffRoutes from './routes/staff';
import borrowerRoutes from './routes/borrowers';
import loanRoutes from './routes/loans';
import paymentRoutes from './routes/payments';
import receiptRoutes from './routes/receipts';
import dashboardRoutes from './routes/dashboard';
import reportRoutes from './routes/reports';
import notificationRoutes from './routes/notifications';
import settingsRoutes from './routes/settings';
import auditRoutes from './routes/audit';
import { refreshOverdue } from './services/loanService';
import { pingDb } from './db/client';

export function createApp() {
  const app = express();
  if (env.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // The web admin panel may be opened over http:// on the office LAN; upgrading
          // its own script/font requests to https would break it. HTTPS deployments are
          // still covered by the HSTS header helmet sets.
          upgradeInsecureRequests: null,
          imgSrc: ["'self'", 'data:', 'blob:'],
        },
      },
    }),
  );
  app.use(cors({ origin: env.corsOrigins.includes('*') ? true : env.corsOrigins, credentials: false }));
  app.use(express.json({ limit: '200kb' }));
  if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'));

  const limiter = rateLimit({ windowMs: env.rateLimitWindowMs, limit: env.rateLimitMax, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => env.isTest });
  const authLimiter = rateLimit({
    windowMs: env.rateLimitWindowMs,
    limit: env.authRateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => env.isTest,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many sign-in attempts. Try again later.' } },
  });

  /**
   * Public APK download so staff can install the Android app from a phone browser.
   * Serves APK_PATH (default: <repo>/dist/LoanLedger.apk). The APK holds no secrets;
   * every API call still requires a login.
   */
  app.get(['/download', '/download/android'], (req, res) => {
    const file = env.apkPath;
    const hasFile = fs.existsSync(file);
    if (!hasFile && !env.apkUrl) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No Android build has been published on this server yet.' } });
      return;
    }
    if (req.path === '/download') {
      const size = hasFile ? ` · ${(fs.statSync(file).size / 1024 / 1024).toFixed(1)} MB` : '';
      res.type('html').send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>LoanLedger for Android</title>
<style>body{font-family:system-ui,sans-serif;background:#0B1F4B;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.c{background:#fff;color:#0F172A;border-radius:16px;padding:28px;max-width:360px;text-align:center}a.b{display:block;background:#1D4ED8;color:#fff;padding:14px;border-radius:10px;text-decoration:none;font-weight:700;margin:18px 0}
small{color:#64748B}</style></head><body><div class="c"><h2>LoanLedger</h2><p>Android app${size}</p>
<a class="b" href="/download/android">Download APK</a><small>After downloading, open the file and allow "Install unknown apps" for your browser if Android asks.</small></div></body></html>`);
      return;
    }
    if (!hasFile) {
      res.redirect(302, env.apkUrl);
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.download(file, path.basename(file));
  });

  /**
   * Web admin panel (the Expo app exported for web: `cd mobile && npm run build:web`).
   * Static files only; every API call it makes still needs a login, and admin-only
   * actions are enforced by the API exactly as for the Android app.
   */
  const adminIndex = path.join(env.adminWebDir, 'index.html');
  app.use('/admin', express.static(env.adminWebDir, { index: false, maxAge: '7d', immutable: true }));
  app.get(['/admin', '/admin/*path'], (_req, res) => {
    if (!fs.existsSync(adminIndex)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'The web admin panel has not been built yet. Run `npm run build:web` in the mobile folder.' } });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(adminIndex);
  });

  app.get('/health', async (_req, res) => {
    let database = 'ok';
    try {
      await pingDb();
    } catch {
      database = 'unreachable';
    }
    res.status(database === 'ok' ? 200 : 503).json({ ok: database === 'ok', service: 'loanledger-api', database, time: new Date().toISOString() });
  });

  const api = express.Router();
  api.use(limiter);
  api.use('/auth/login', authLimiter);
  api.use('/auth', authRoutes);
  api.use(requireAuth);
  api.use('/dashboard', dashboardRoutes);
  api.use('/staff', staffRoutes);
  api.use('/borrowers', borrowerRoutes);
  api.use('/loans', loanRoutes);
  api.use('/payments', paymentRoutes);
  api.use('/receipts', receiptRoutes);
  api.use('/reports', reportRoutes);
  api.use('/notifications', notificationRoutes);
  api.use('/settings', settingsRoutes);
  api.use('/audit-logs', requireAdmin, auditRoutes);
  api.post('/maintenance/refresh-overdue', requireAdmin, async (_req, res) => {
    res.json(await refreshOverdue());
  });
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
