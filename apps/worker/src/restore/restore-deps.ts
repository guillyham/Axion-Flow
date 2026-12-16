// What the pieces of the restore program share (restore-service.ts puts them together).
import { statfs } from 'node:fs/promises';
import type { Db } from '@rr/db';
import type { Config } from '@rr/shared';
import type { DispatcherLogger } from '../outbox.js';

export type RestoreDeps = {
  /** As the migrator, who owns the tables (DATABASE_URL of this program only). */
  db: Db;
  config: Config;
  logger: DispatcherLogger;
  now: () => Date;
  signal: AbortSignal;
  /** From closing the app to touching anything: the api and the worker notice and let go. */
  closeWaitMs: number;
  /** The waits before finishing is tried again; past the last one the screen says it fails. */
  finishRetryWaitsMs: number[];
  /** And from then on it is tried this often: the app is closed until it works. */
  finishEveryMs: number;
  /** Free bytes on the volume holding `folder`; tests tell it instead. */
  freeBytes: (folder: string) => Promise<number>;
};

export async function freeBytesOnVolume(folder: string): Promise<number> {
  const volume = await statfs(folder);
  return Number(volume.bavail) * Number(volume.bsize);
}
