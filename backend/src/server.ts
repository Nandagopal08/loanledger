import { env } from './config/env';
import { connectDb, disconnectDb, migrate, pendingMigrations, pingDb } from './db/client';
import { createApp } from './app';
import { startScheduler, stopScheduler } from './jobs/scheduler';

async function main() {
  connectDb();
  const info = await pingDb();
  console.log(`[db] connected to ${info.database} (${info.version.split(' on ')[0]})`);
  if (env.migrateOnStart) await migrate();
  else {
    const pending = await pendingMigrations();
    if (pending.length) throw new Error(`Database has pending migrations (${pending.join(', ')}). Run: npm run db:migrate`);
  }
  const app = createApp();
  const server = app.listen(env.port, '0.0.0.0', () => {
    console.log(`LoanLedger API listening on http://0.0.0.0:${env.port}/api/v1 (${env.nodeEnv})`);
  });
  if (env.jobsEnabled) startScheduler();
  const shutdown = async () => {
    stopScheduler();
    server.close();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error('Failed to start:', e.message);
  process.exit(1);
});
