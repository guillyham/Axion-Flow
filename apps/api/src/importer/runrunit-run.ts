// The one way into the Runrun.it import (spec §10), shared by the command line
// (`pnpm import:runrunit`, import-runrunit.ts) and Configurações › Importar (apps/api/src/imports/):
// connect with an App-Key and User-Token, check them with one small request, then run the import
// with the response cache and progress file of RR_RUNRUNIT_DIR, so a run started in one way
// continues in the other.
//
// The credentials live only in the connection's client (runrunit-client.ts puts them in request
// headers and nowhere else): nothing here writes, logs or returns them.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ImportRefusalReason } from '@rr/shared';
import { openProgressFile, type EntityProgress } from './import-progress.js';
import type { ImportCounts } from './imported-rows.js';
import { createCachedSource, type CachedSource } from './response-cache.js';
import {
  createRunrunitClient,
  DEFAULT_PAUSE_MS,
  RunrunitError,
  RunrunitRateLimitError,
  type RunrunitClient,
} from './runrunit-client.js';
import { importFromRunrunit, type ImportDeps } from './runrunit-import.js';

/** The pause between two requests (runrunit-client.ts), for the time-left estimates. */
export { DEFAULT_PAUSE_MS };

/** The request that checks the credentials: one person, the smallest list an admin can read. */
export const CREDENTIALS_CHECK_PATH = '/users?limit=1&page=1';

export type RunrunitConnectionOptions = {
  appKey: string;
  userToken: string;
  /** RR_RUNRUNIT_DIR: the saved answers and the progress file. */
  dir: string;
  /** Ask Runrun.it again instead of reading the saved answers. */
  refresh: boolean;
  /** Tests and the e2e server pass the fake Runrun.it here; otherwise the real API. */
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  pauseMs?: number;
};

export type RunrunitConnection = {
  client: RunrunitClient;
  source: CachedSource;
  dir: string;
  pauseMs: number;
};

export function connectToRunrunit(options: RunrunitConnectionOptions): RunrunitConnection {
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS;
  const client = createRunrunitClient({
    appKey: options.appKey,
    userToken: options.userToken,
    pauseMs,
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  const source = createCachedSource({ client, dir: options.dir, refresh: options.refresh });
  return { client, source, dir: options.dir, pauseMs };
}

export type CredentialsCheck = { ok: true } | { ok: false; reason: ImportRefusalReason };

/**
 * Asks Runrun.it for one person, past the cache, so the answer says whether it takes these
 * credentials now. A refused pair is `wrong_credentials` (Runrun.it answers 401, or 403 for a
 * user who may not list people, who could not import them either).
 */
export async function checkRunrunitCredentials(
  connection: RunrunitConnection,
): Promise<CredentialsCheck> {
  try {
    await connection.client.get(CREDENTIALS_CHECK_PATH);
    return { ok: true };
  } catch (error) {
    if (error instanceof RunrunitRateLimitError) return { ok: false, reason: 'rate_limited' };
    if (error instanceof RunrunitError && (error.status === 401 || error.status === 403)) {
      return { ok: false, reason: 'wrong_credentials' };
    }
    if (error instanceof RunrunitError) return { ok: false, reason: 'source_error' };
    return { ok: false, reason: 'unreachable' };
  }
}

/** The import through `connection`, with the progress file of its folder. */
export async function runRunrunitImport(
  connection: RunrunitConnection,
  deps: Omit<ImportDeps, 'source' | 'progress'>,
): Promise<Record<string, ImportCounts>> {
  return importFromRunrunit({
    ...deps,
    source: connection.source,
    progress: await openProgressFile(connection.dir),
  });
}

/** Whether a run stopped halfway in `dir` (a 429, Parar, a restart): the next one continues it. */
export async function hasUnfinishedRunrunitImport(dir: string): Promise<boolean> {
  const file = join(dir, 'progress.json');
  if (!existsSync(file)) return false;
  const passes = JSON.parse(await readFile(file, 'utf8')) as Record<string, EntityProgress>;
  return Object.values(passes).some((pass) => pass.status === 'running');
}
