// The API process: builds the app and listens until it is told to stop.
//
//   pnpm --filter @rr/api start
//
// Reads the environment (DATABASE_URL, PUBLIC_URL, PORT, …; see .env.example)
// plus HOST, the address to listen on (default 0.0.0.0, every interface). The database must
// already be migrated. On start it repairs any person whose role disagrees with their permission
// profile (maintenance/align-roles.ts), then converts any permission profile stored before reaches
// (maintenance/convert-profiles-to-reaches.ts) and logs an error for any that an older version saved
// after that (maintenance/replaced-permission-keys.ts). SIGTERM or SIGINT closes the app and the
// pool (http/listen.ts).
import { pathToFileURL } from 'node:url';
import { createDb, openConnections, SERVICE_IDLE_TIMEOUT_MS } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { buildApp } from './app.js';
import { listenUntilStopped } from './http/listen.js';
import { alignRolesOfEveryCompany } from './maintenance/align-roles.js';
import { convertProfilesOfEveryCompany } from './maintenance/convert-profiles-to-reaches.js';
import { START_ME_AGAIN, untilAppOpens } from './restore/closed-app.js';
import { reportReplacedKeys } from './maintenance/replaced-permission-keys.js';

async function main(): Promise<void> {
  const config = loadConfig();
  await untilAppOpens(config.backupsDir, () =>
    console.warn('a backup is being restored: the api starts when it ends'),
  );
  // Connections kept open and opened now: the first page after a quiet moment, or after a
  // restart, finds them ready (SERVICE_IDLE_TIMEOUT_MS).
  const db = createDb(config.databaseUrl, { idleTimeoutMs: SERVICE_IDLE_TIMEOUT_MS });
  await openConnections(db);
  let startAgain = () => {};
  let app;
  try {
    app = await buildApp({ db, config, onDatabaseReplaced: () => startAgain() });
    const repaired = await alignRolesOfEveryCompany(db);
    if (repaired > 0) app.log.info({ repaired }, 'roles put back in step with their profiles');
    const converted = await convertProfilesOfEveryCompany(db);
    if (converted.changedProfileIds.length > 0) {
      const { changedProfileIds, gainedOwnTasks, lostAdjustingOthersTime } = converted;
      app.log.info({ profileIds: changedProfileIds }, 'permission profiles converted to reaches');
      // The only two things the conversion changes in what a profile allows: said on their own, so
      // whoever installs the version knows whom to tell.
      app.log.info(
        { profiles: gainedOwnTasks },
        'of those, profiles that edited only the tasks of others and now edit their own too',
      );
      app.log.info(
        { profiles: lostAdjustingOthersTime },
        'of those, profiles that no longer adjust the hours of others',
      );
    }
    await reportReplacedKeys(db, app.log);
  } catch (error) {
    await db.$client.end();
    throw error;
  }

  const { stop } = await listenUntilStopped(app, {
    port: config.port,
    onClosed: () => db.$client.end(),
  });
  startAgain = () => stop('a backup was restored', START_ME_AGAIN);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`api failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
