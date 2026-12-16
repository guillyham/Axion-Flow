// The worker process: drains the outbox, and runs its other loops (search index, chain rules,
// webhook deliveries, backups), until it is told to stop.
//
//   pnpm --filter @rr/worker start
//
// Reads the same environment as the API (DATABASE_URL, RR_FILES_DIR, …). The database must already be
// migrated. SIGTERM or SIGINT stops it cleanly: the event in flight finishes, the lock is
// released, the pool closes. A second signal, or 30 s without finishing, exits at once (the
// event in flight is then dispatched again by the next worker). A backup in progress is stopped,
// its partial files removed, and it is recorded as interrupted.
//
// While a backup is restored (restore/closed-app.ts) nothing may work on the database: the worker
// stops the same way, and the one started in its place waits for the restore to end.
import { pathToFileURL } from 'node:url';
import { FileStore } from '@rr/api/src/files/store.js';
import { ClosedApp, START_ME_AGAIN, untilAppOpens } from '@rr/api/src/restore/closed-app.js';
import { createWebhookProjector } from '@rr/api/src/webhooks/project-entity.js';
import { assertServerSupported, createDb, SERVICE_IDLE_TIMEOUT_MS } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { parseBacklogHours } from './backlog-hours.js';
import { runBackups } from './backups.js';
import { runChainRuleUpdates } from './chain-rule-updates.js';
import { createHandlers } from './handlers.js';
import { jsonLogger, runDispatcher } from './outbox.js';
import { runSearchIndex } from './search-index.js';
import { runWebhookDeliveries } from './webhooks.js';

const SHUTDOWN_GRACE_MS = 30_000;

async function main(): Promise<void> {
  const config = loadConfig();
  // Read before starting, so a mistyped setting stops the worker with its message.
  const backlogHours = parseBacklogHours(process.env.RR_SEARCH_BACKLOG_HOURS);
  const logger = jsonLogger;
  const stop = new AbortController();
  const db = createDb(config.databaseUrl, { idleTimeoutMs: SERVICE_IDLE_TIMEOUT_MS });
  const projector = createWebhookProjector({ db, config });

  const onSignal = (name: string) => {
    if (stop.signal.aborted) {
      logger.warn('second stop signal; exiting now', { signal: name });
      process.exit(1);
    }
    logger.info('stopping', { signal: name });
    stop.abort();
    setTimeout(() => {
      logger.error('did not stop in time; exiting now', { graceMs: SHUTDOWN_GRACE_MS });
      process.exit(1);
    }, SHUTDOWN_GRACE_MS).unref();
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);

  const closedApp = new ClosedApp({
    backupsDir: config.backupsDir,
    onClosed: () => {
      process.exitCode = START_ME_AGAIN;
      onSignal('a backup is being restored');
    },
  });
  try {
    await untilAppOpens(
      config.backupsDir,
      () => logger.warn('a backup is being restored: the worker starts when it ends'),
      stop.signal,
    );
    closedApp.start();
    await assertServerSupported(db);
    logger.info('worker started');
    await Promise.all([
      runSearchIndex({
        db,
        signal: stop.signal,
        logger,
        backlogHours,
      }),
      runDispatcher({
        db,
        handlers: createHandlers({ logger, db, files: new FileStore(config.filesDir) }),
        signal: stop.signal,
      }),
      runChainRuleUpdates({ db, signal: stop.signal, logger }),
      runWebhookDeliveries({
        db,
        config,
        project: projector.read,
        signal: stop.signal,
        logger,
        allowPrivate: process.env.RR_WEBHOOKS_ALLOW_PRIVATE === 'true',
      }),
      runBackups({ db, config, signal: stop.signal, logger }),
    ]);
    logger.info('worker stopped');
  } finally {
    closedApp.stop();
    await projector.close();
    await db.$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`worker failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
