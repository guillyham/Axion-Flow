// Deployment's one-shot migrator, with an opt-in empty local-trial administrator.
import { createDb, runMigrations } from '@rr/db';
import { bootstrapEmptyTrial, parseTrialBootstrap } from './deployment-bootstrap.js';

async function main() {
  // Validate before opening a connection or applying migrations.
  const trial = parseTrialBootstrap(process.env);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const db = createDb(url);
  try {
    await runMigrations(db);
    if (trial && (await bootstrapEmptyTrial(db, trial)))
      console.log('Local trial administrator created. Credentials remain in .env.');
    console.log('Deployment migrations applied.');
  } finally {
    await db.$client.end();
  }
}

main().catch(() => {
  // Database driver errors may include connection parameters; do not print them.
  console.error(
    'Deployment setup failed. Check database configuration and migration compatibility.',
  );
  process.exitCode = 1;
});
