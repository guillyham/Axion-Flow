// The API process: builds the app and listens until it is told to stop.
//
//   pnpm --filter @rr/api start
//
// Reads the environment (DATABASE_URL, PUBLIC_URL, PORT, …; see .env.example)
// plus HOST, the address to listen on (default 0.0.0.0, every interface). The database must
// already be migrated. On start it repairs any person whose role disagrees with their permission
// profile (maintenance/align-roles.ts). SIGTERM or SIGINT closes the app and the pool
// (http/listen.ts).
import { pathToFileURL } from 'node:url';
import { createDb } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { buildApp } from './app.js';
import { listenUntilStopped } from './http/listen.js';
import { alignRolesOfEveryCompany } from './maintenance/align-roles.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  let app;
  try {
    app = await buildApp({ db, config });
    const repaired = await alignRolesOfEveryCompany(db);
    if (repaired > 0) app.log.info({ repaired }, 'roles put back in step with their profiles');
  } catch (error) {
    await db.$client.end();
    throw error;
  }

  await listenUntilStopped(app, { port: config.port, onClosed: () => db.$client.end() });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`api failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
