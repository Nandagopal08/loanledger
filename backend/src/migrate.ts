/** npm run db:migrate - apply pending SQL migrations to DATABASE_URL (e.g. your Supabase project). */
import { connectDb, disconnectDb, migrate, pingDb } from './db/client';

async function main() {
  connectDb();
  const info = await pingDb();
  console.log(`Connected to ${info.database}`);
  const applied = await migrate(true);
  console.log(applied.length ? `Applied ${applied.length} migration(s).` : 'Database is up to date.');
  await disconnectDb();
}

main().catch(async (e) => {
  console.error(e.message);
  await disconnectDb();
  process.exit(1);
});
