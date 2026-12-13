// What the pieces of the worker's backup loop share (backups.ts runs them): the options the loop
// is started with, filled in with their defaults, and two small helpers, one to run a backup
// command as the system and one to send an alert without ever stopping the loop.
import { statfs } from 'node:fs/promises';
import type { Db } from '@rr/db';
import type { Config } from '@rr/shared';
import type { DumpRunner } from '@rr/api/src/backups/dump.js';
import { destinationClientFor } from '@rr/api/src/backups/destinations.js';
import { executeCommand, type CommandDef } from '@rr/api/src/commands/bus.js';
import { systemActor } from '@rr/api/src/commands/companies.js';
import { sendBackupAlert, type BackupAlert, type SendBackupAlert } from './backup-alert.js';
import type { DispatcherLogger } from './outbox.js';

export type BackupLoopOptions = {
  db: Db;
  config: Config;
  signal: AbortSignal;
  logger: DispatcherLogger;
  now?: () => Date;
  /** Tests only: instead of the installed pg_dump (findPgDump). */
  dump?: DumpRunner;
  /** Tests only: fake destinations. */
  clientFor?: typeof destinationClientFor;
  /** Free bytes on the volume holding `folder`; tests tell it instead. */
  freeBytes?: (folder: string) => Promise<number>;
  /** Tests only: instead of e-mailing the administrators. */
  sendAlert?: SendBackupAlert;
  /** How often the loop looks for work. */
  pollMs?: number;
  /** Tests only: how often a running backup's lease is renewed. */
  leaseRenewMs?: number;
  /** Tests only: the waits before recording a finished backup is tried again. */
  finishRetryWaitsMs?: number[];
};

/** The options with every default filled in. */
export type BackupWork = {
  db: Db;
  config: Config;
  signal: AbortSignal;
  logger: DispatcherLogger;
  now: () => Date;
  /** Null: find the installed pg_dump for the server, at each backup. */
  dump: DumpRunner | null;
  clientFor: typeof destinationClientFor;
  freeBytes: (folder: string) => Promise<number>;
  sendAlert: SendBackupAlert;
  leaseRenewMs: number;
  finishRetryWaitsMs: number[];
};

/** How often a running backup's lease is renewed: well inside the lease (backup-run.ts). */
const LEASE_RENEW_MS = 60_000;
/** Recording a finished backup is tried 4 times over about 20 s, well inside the lease. */
const FINISH_RETRY_WAITS_MS = [1000, 5000, 15_000];

export function backupWorkOf(options: BackupLoopOptions): BackupWork {
  return {
    db: options.db,
    config: options.config,
    signal: options.signal,
    logger: options.logger,
    now: options.now ?? (() => new Date()),
    dump: options.dump ?? null,
    clientFor: options.clientFor ?? destinationClientFor,
    freeBytes: options.freeBytes ?? freeBytesOnVolume,
    sendAlert: options.sendAlert ?? sendBackupAlert,
    leaseRenewMs: options.leaseRenewMs ?? LEASE_RENEW_MS,
    finishRetryWaitsMs: options.finishRetryWaitsMs ?? FINISH_RETRY_WAITS_MS,
  };
}

/** The space an unprivileged process may still write on the volume holding `folder`. */
async function freeBytesOnVolume(folder: string): Promise<number> {
  const volume = await statfs(folder);
  return Number(volume.bavail) * Number(volume.bsize);
}

/** Runs a backup command as the system for `companyId`, at `now` (the work's clock by default). */
export async function runAsSystem<I, O>(
  work: BackupWork,
  companyId: string,
  command: CommandDef<I, O>,
  input: I,
  now: Date = work.now(),
): Promise<O> {
  const { result } = await executeCommand(
    work.db,
    { actor: systemActor(companyId), now },
    command,
    input,
  );
  return result;
}

/** Sends an alert after the failure was committed; a failure to send never stops the loop. */
export async function alertQuietly(
  work: BackupWork,
  companyId: string,
  alert: BackupAlert,
): Promise<void> {
  try {
    await work.sendAlert(
      { db: work.db, config: work.config, logger: work.logger },
      companyId,
      alert,
    );
  } catch {
    work.logger.warn('a backup alert could not be sent', { companyId, kind: alert.kind });
  }
}
