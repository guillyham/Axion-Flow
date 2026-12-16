// The restore program's process (Restaurar backup; restore design, 2026-12-16):
//
//   pnpm --filter @rr/worker start:restore
//
// Apart from the api because it needs what the api must never have: DATABASE_URL here is the
// migrator's, who owns the tables. It is in the worker's image, which has PostgreSQL's own tools.
// Reads the same environment as the worker otherwise, and needs no RR_SECRETS_KEY. SIGTERM or
// SIGINT stops it; a restore cut short is picked up, or given up, by its next start.
import { pathToFileURL } from 'node:url';
import { createDb } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { listenUntilStopped } from '@rr/api/src/http/listen.js';
import { buildRestoreApp } from '@rr/api/src/restore/restore-app.js';
import { jsonLogger } from './outbox.js';
import { freeBytesOnVolume } from './restore/restore-deps.js';
import { RestoreService } from './restore/restore-service.js';

/** The api and the worker look every second; the worker then has 30 s to let go (main.ts). */
const CLOSE_WAIT_MS = 33_000;
const FINISH_RETRY_WAITS_MS = [5_000, 30_000];
const FINISH_EVERY_MS = 60_000;
/** Who is asking, and the restore's own short questions; the tools connect by themselves. */
const CONNECTIONS = 3;
/** A file sent and left there is thrown away after a day: it takes as much room as a backup. */
const LEFT_AFTER_MS = 24 * 60 * 60_000;

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createDb(config.databaseUrl, { maxConnections: CONNECTIONS });
  const stopping = new AbortController();
  const service = new RestoreService({
    db,
    config,
    logger: jsonLogger,
    now: () => new Date(),
    signal: stopping.signal,
    closeWaitMs: CLOSE_WAIT_MS,
    finishRetryWaitsMs: FINISH_RETRY_WAITS_MS,
    finishEveryMs: FINISH_EVERY_MS,
    freeBytes: freeBytesOnVolume,
  });
  await service.recover();
  const app = await buildRestoreApp({ db, config, actions: service });
  app.addHook('onClose', async () => {
    stopping.abort();
    await service.working.catch(() => undefined);
  });
  const cleaning = setInterval(() => {
    service.discardIfLeft(LEFT_AFTER_MS).catch((error: unknown) => {
      app.log.warn({ err: error }, 'a file left unrestored could not be removed');
    });
  }, 60 * 60_000);
  cleaning.unref();
  await listenUntilStopped(app, { port: config.port, onClosed: () => db.$client.end() });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`restore failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
