// The restore program's one restore at a time, from the first byte of the file to the app open
// again (restore design, 2026-12-16). Where it is goes to a file (restore/restore-state.ts) at
// every turn, and `recover` goes on from it after a restart. The parts' one-time keys are only
// ever in memory: after a restart the browser sends them again and has the file checked anew.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, open, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { backupRuns } from '@rr/db';
import {
  AppError,
  newId,
  type CheckRestoreBody,
  type RestoreFailureCode,
  type RestoreStage,
  type RestoreStateResponse,
  type StartRestoreBody,
  type StartRestoreUploadBody,
} from '@rr/shared';
import { and, eq, sql } from 'drizzle-orm';
import { removePartialFiles } from '@rr/api/src/backups/backup-file.js';
import { finishBackupRun } from '@rr/api/src/commands/backup-runs.js';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { systemActor } from '@rr/api/src/commands/companies.js';
import { errorLogSerializer } from '@rr/api/src/http/log.js';
import type { RestoreActions } from '@rr/api/src/restore/restore-actions.js';
import { filesNotIn, removeFiles } from '@rr/api/src/restore/restore-files.js';
import { RestoreRefusal } from '@rr/api/src/restore/restore-refusal.js';
import {
  readStoredRestore,
  removeUpload,
  setAsideUnreadable,
  storeRestore,
  uploadPathOf,
  type RestoreRun,
  type RestoringPerson,
  type StoredRestore,
} from '@rr/api/src/restore/restore-state.js';
import { checkBackup, countsHere, isEmpty, type FileKeys } from './check-backup.js';
import type { RestoreDeps } from './restore-deps.js';
import { replaceEverything, RestoreFailure } from './run-restore.js';
import { settleRestore } from './settle-restore.js';

/** Kept free beside the file itself while it arrives: the app goes on writing meanwhile. */
const UPLOAD_SPARE_BYTES = 512 * 1024 ** 2;

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

export class RestoreService implements RestoreActions {
  /** The check or the restore going on in the background; tests and the shutdown wait for it. */
  working: Promise<void> = Promise.resolve();
  #stored: StoredRestore | null = null;
  #keys: FileKeys = new Map();
  /** One change of the stored file at a time, in order. */
  #writing: Promise<void> = Promise.resolve();
  /** One request at a time: each looks at where the restore is, waits, and then changes it. */
  #asking: Promise<unknown> = Promise.resolve();
  private readonly deps: RestoreDeps;

  constructor(deps: RestoreDeps) {
    this.deps = deps;
  }

  current(): RestoreStateResponse | null {
    return this.#stored?.state ?? null;
  }

  isClosed(): boolean {
    return this.#stored?.isClosed === true;
  }

  holdsToken(token: string): boolean {
    const expected = this.#stored?.run?.tokenHash;
    if (expected === undefined) return false;
    return timingSafeEqual(Buffer.from(hashOf(token)), Buffer.from(expected));
  }

  beginUpload(body: StartRestoreUploadBody): Promise<RestoreStateResponse> {
    return this.#inTurn(() => this.#beginUpload(body));
  }

  async #beginUpload(body: StartRestoreUploadBody): Promise<RestoreStateResponse> {
    this.#refuseWhileBusy();
    const { backupsDir } = this.deps.config;
    const path = uploadPathOf(backupsDir);
    await removeUpload(backupsDir);
    await mkdir(dirname(path), { recursive: true });
    const free = await this.deps.freeBytes(backupsDir);
    if (free < body.sizeBytes + UPLOAD_SPARE_BYTES) throw new AppError('restore_no_space', 409);
    await (await open(path, 'w', 0o600)).close();
    this.#keys.clear();
    this.#stored = {
      isClosed: false,
      run: null,
      state: {
        id: newId(),
        phase: 'uploading',
        fileName: body.fileName,
        sizeBytes: body.sizeBytes,
        receivedBytes: 0,
        overview: null,
        refusal: null,
        stage: null,
        stages: [],
        percent: null,
        failure: null,
        safetyBackupFileName: null,
      },
    };
    await this.#store();
    return this.#stored.state;
  }

  receivePiece(id: string, offset: number, piece: Buffer): Promise<RestoreStateResponse> {
    return this.#inTurn(async () => {
      const { receivedBytes, sizeBytes } = this.#stateOf(id, ['uploading']);
      const isNext = offset === receivedBytes && offset + piece.length <= sizeBytes;
      if (!isNext) throw new AppError('restore_piece_misplaced', 409, { receivedBytes });
      // Counted only once whole: a piece cut short is written over by the next try.
      await writeAt(uploadPathOf(this.deps.config.backupsDir), offset, piece);
      await this.#change({ receivedBytes: offset + piece.length });
      return this.#stored!.state;
    });
  }

  check(id: string, body: CheckRestoreBody): Promise<RestoreStateResponse> {
    return this.#inTurn(() => this.#check(id, body));
  }

  async #check(id: string, body: CheckRestoreBody): Promise<RestoreStateResponse> {
    const state = this.#stateOf(id, ['uploading', 'refused', 'ready']);
    if (state.receivedBytes !== state.sizeBytes)
      throw new AppError('restore_piece_misplaced', 409, { receivedBytes: state.receivedBytes });
    this.#keys = new Map(
      body.fileKeys.map(({ part, fileKey }) => [part, Buffer.from(fileKey, 'base64')]),
    );
    await this.#change({ phase: 'checking', percent: 0, overview: null, refusal: null });
    this.working = this.#checkInBackground(body.publicKey);
    return this.#stored!.state;
  }

  async #checkInBackground(publicKey: string): Promise<void> {
    const path = uploadPathOf(this.deps.config.backupsDir);
    try {
      const overview = await checkBackup(this.deps, path, publicKey, this.#keys, (percent) => {
        this.#stored!.state.percent = percent;
      });
      await this.#change({ phase: 'ready', percent: null, overview });
    } catch (error) {
      if (this.deps.signal.aborted) return;
      const refusal = error instanceof RestoreRefusal ? error.code : 'check_failed';
      this.deps.logger.warn('a backup sent to be restored was refused', {
        refusal,
        err: errorLogSerializer(error as Error),
      });
      await this.#change({ phase: 'refused', percent: null, refusal });
    }
  }

  start(id: string, person: RestoringPerson, body: StartRestoreBody): Promise<{ token: string }> {
    return this.#inTurn(() => this.#start(id, person, body));
  }

  async #start(
    id: string,
    person: RestoringPerson,
    body: StartRestoreBody,
  ): Promise<{ token: string }> {
    const { includes } = this.#stateOf(id, ['ready']).overview!;
    const isThere =
      (!body.includesDatabase || includes.database) && (!body.includesFiles || includes.files);
    if (!isThere) throw new AppError('conflict', 409, undefined, 'The backup does not have that');
    const [running] = await this.deps.db
      .select({ id: backupRuns.id })
      .from(backupRuns)
      .where(eq(backupRuns.status, 'running'))
      .limit(1);
    if (running) throw new AppError('backup_running', 409);

    // Counted again: a file checked waits for hours, and people go on working meanwhile.
    const makesSafetyBackup = body.includesDatabase && !isEmpty(await countsHere(this.deps));
    const stages: RestoreStage[] = [];
    if (makesSafetyBackup) stages.push('safety_backup');
    if (body.includesFiles) stages.push('files');
    if (body.includesDatabase) stages.push('database');
    stages.push('finishing');
    const token = randomBytes(32).toString('hex');
    const run: RestoreRun = {
      startedAt: this.deps.now().toISOString(),
      startedBy: person,
      tokenHash: hashOf(token),
      includesDatabase: body.includesDatabase,
      includesFiles: body.includesFiles,
      grantsSql: null,
      keptRuns: [],
      transactionId: null,
    };
    await this.#change(
      { phase: 'running', stages, stage: stages[0]!, percent: null },
      { isClosed: true, run },
    );
    this.deps.logger.info('a restore started', { restoreId: id, stages });
    this.working = this.#runInBackground(makesSafetyBackup);
    return { token };
  }

  async #runInBackground(makesSafetyBackup: boolean): Promise<void> {
    const progress = {
      stage: (stage: RestoreStage) => this.#change({ stage, percent: null }),
      percent: (percent: number | null) => {
        this.#stored!.state.percent = percent;
      },
      save: async (changes: Partial<RestoreRun>) => {
        await this.#change({}, { run: { ...this.#stored!.run!, ...changes } });
      },
      safetyBackup: (safetyBackupFileName: string) => this.#change({ safetyBackupFileName }),
    };
    try {
      await delay(this.deps.closeWaitMs, undefined, { signal: this.deps.signal });
      const run = this.#stored!.run!;
      await replaceEverything(this.deps, run, this.#keys, progress, makesSafetyBackup);
    } catch (error) {
      await this.#afterFailure(error as Error);
      return;
    }
    await this.#finish();
  }

  /** Nothing was replaced, unless the answer to the commit was lost: the database is asked. */
  async #afterFailure(error: Error): Promise<void> {
    this.deps.logger.error('a restore stopped', {
      err: errorLogSerializer((error.cause ?? error) as Error),
    });
    // Stopping: the next start looks at what became of it (recover).
    if (this.deps.signal.aborted) return;
    const wasCommitted = await this.#wasCommitted();
    if (this.deps.signal.aborted) return;
    if (wasCommitted) return await this.#finish();
    const failure = error instanceof RestoreFailure ? error.code : 'database_failed';
    await this.#reopen('failed', failure);
  }

  /** Whether the transaction that replaces the database went through. */
  async #wasCommitted(): Promise<boolean> {
    const transactionId = this.#stored?.run?.transactionId;
    if (!transactionId) return false;
    while (!this.deps.signal.aborted) {
      try {
        const { rows } = await this.deps.db.execute<{ status: string | null }>(
          sql`SELECT pg_xact_status(${transactionId}::xid8) AS status`,
        );
        if (rows[0]?.status !== 'in progress') return rows[0]?.status === 'committed';
      } catch (error) {
        // PostgreSQL is away, perhaps the very reason: nothing can be said until it is back.
        this.deps.logger.warn('waiting for the database to say whether it was replaced', {
          err: errorLogSerializer(error as Error),
        });
      }
      await delay(1000, undefined, { signal: this.deps.signal }).catch(() => undefined);
    }
    return false;
  }

  async #finish(): Promise<void> {
    const { state, run } = this.#stored!;
    await this.#change({ stage: 'finishing', percent: null });
    const facts = {
      restoreId: state.id,
      fileName: state.fileName,
      backupCreatedAt: state.overview!.createdAt,
      safetyBackupFileName: state.safetyBackupFileName,
    };
    const waits = [...this.deps.finishRetryWaitsMs];
    while (!this.deps.signal.aborted) {
      try {
        await settleRestore(this.deps, run!, facts);
        await this.#reopen('succeeded', null);
        this.deps.logger.info('a restore ended well', { restoreId: state.id });
        return;
      } catch (error) {
        if (this.deps.signal.aborted) return;
        this.deps.logger.error('finishing a restore failed', {
          err: errorLogSerializer(error as Error),
        });
        const waitMs = waits.shift();
        if (waitMs === undefined) {
          // Only attachments were added: nothing was replaced, so nobody has to wait.
          if (!run!.includesDatabase) return await this.#reopen('failed', 'files_failed');
          // The backup's data is in but not ready for people: the app stays closed, says so, and
          // it is tried until it works, also by the next start of this program.
          await this.#change({ phase: 'failed', failure: 'finishing_failed' }).catch(() => {});
        }
        await delay(waitMs ?? this.deps.finishEveryMs, undefined, {
          signal: this.deps.signal,
        }).catch(() => undefined);
      }
    }
  }

  async #reopen(phase: 'succeeded' | 'failed', failure: RestoreFailureCode | null): Promise<void> {
    this.#keys.clear();
    await removeUpload(this.deps.config.backupsDir);
    await this.#change({ phase, failure, percent: null }, { isClosed: false });
  }

  discard(id: string): Promise<void> {
    return this.#inTurn(() => this.#discard(id));
  }

  async #discard(id: string): Promise<void> {
    this.#refuseWhileBusy();
    this.#stateOf(id, ['uploading', 'ready', 'refused', 'succeeded', 'failed']);
    this.#keys.clear();
    await removeUpload(this.deps.config.backupsDir);
    this.#stored = null;
    await this.#store();
  }

  /** Throws away a file sent `afterMs` ago or more that nobody went on to restore. */
  async discardIfLeft(afterMs: number): Promise<void> {
    const state = this.#stored?.state;
    if (!state || !['uploading', 'ready', 'refused'].includes(state.phase)) return;
    const info = await stat(uploadPathOf(this.deps.config.backupsDir)).catch(() => null);
    if (info && this.deps.now().getTime() - info.mtimeMs < afterMs) return;
    await this.discard(state.id);
  }

  /** At the program's start: goes on from where the last one was stopped. */
  async recover(): Promise<void> {
    const { backupsDir, filesDir } = this.deps.config;
    const unreadable = await setAsideUnreadable(backupsDir);
    if (unreadable !== null)
      this.deps.logger.error('what was kept of the last restore cannot be read; put aside', {
        path: unreadable,
      });
    this.#stored = await readStoredRestore(backupsDir);
    const stored = this.#stored;
    if (!stored) return;
    if (['uploading', 'checking', 'ready', 'refused'].includes(stored.state.phase))
      return await this.#recoverUpload(stored.state);
    if (!stored.isClosed) return;

    if (await this.#wasCommitted()) {
      await this.#change({ phase: 'running', failure: null });
      this.working = this.#finish();
      return;
    }
    if (this.deps.signal.aborted) return;
    this.deps.logger.warn('the program stopped during a restore; nothing was replaced', {
      restoreId: stored.state.id,
    });
    await this.#endInterruptedBackup(stored.run!.startedBy.companyId);
    const halfWritten = (await filesNotIn(filesDir, new Set())).filter((name) =>
      name.includes('.'),
    );
    await removeFiles(filesDir, halfWritten);
    await this.#reopen('failed', 'interrupted');
  }

  /**
   * The backup of what was here, cut short: while it counts as running no other can be made. The
   * worker waits for the app to open, so nobody else's is running.
   */
  async #endInterruptedBackup(companyId: string): Promise<void> {
    const running = await this.deps.db
      .select({ id: backupRuns.id })
      .from(backupRuns)
      .where(and(eq(backupRuns.companyId, companyId), eq(backupRuns.status, 'running')));
    const context = { actor: systemActor(companyId), now: this.deps.now() };
    for (const { id } of running)
      await executeCommand(this.deps.db, context, finishBackupRun, {
        id,
        outcome: {
          status: 'failed',
          errorCode: 'interrupted',
          errorMessage: 'The restore it was made for was stopped',
        },
      });
    await removePartialFiles(this.deps.config.backupsDir);
  }

  /** The keys went with the memory: the browser has the file checked again. */
  async #recoverUpload(state: RestoreStateResponse): Promise<void> {
    await this.#change({ phase: 'uploading', overview: null, refusal: null, percent: null });
    const info = await stat(uploadPathOf(this.deps.config.backupsDir)).catch(() => null);
    if (info === null || info.size < state.receivedBytes) await this.discard(state.id);
  }

  #stateOf(id: string, phases: RestoreStateResponse['phase'][]): RestoreStateResponse {
    const state = this.#stored?.state;
    if (state === undefined || state.id !== id) throw new AppError('not_found', 404);
    if (!phases.includes(state.phase)) throw new AppError('conflict', 409);
    return state;
  }

  #refuseWhileBusy(): void {
    const phase = this.#stored?.state.phase;
    if (phase === 'checking' || phase === 'running' || this.isClosed())
      throw new AppError('conflict', 409, undefined, 'A restore is going on');
  }

  /** Runs `work` once those asked before it ended, however they did. */
  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#asking.then(work);
    this.#asking = turn.catch(() => undefined);
    return turn;
  }

  /** Says where it is now, once that is on the disk: a full one leaves things as they were. */
  async #change(
    changes: Partial<RestoreStateResponse>,
    rest: Partial<Omit<StoredRestore, 'state'>> = {},
  ): Promise<void> {
    const before = this.#stored!;
    const next = { ...before, ...rest, state: { ...before.state, ...changes } };
    this.#stored = next;
    try {
      await this.#store();
    } catch (error) {
      if (this.#stored === next) this.#stored = before;
      throw error;
    }
  }

  async #store(): Promise<void> {
    const { backupsDir } = this.deps.config;
    const writing = this.#writing.then(() => storeRestore(backupsDir, this.#stored));
    this.#writing = writing.catch(() => undefined);
    await writing;
  }
}

async function writeAt(path: string, offset: number, piece: Buffer): Promise<void> {
  const file = await open(path, 'r+');
  try {
    let written = 0;
    while (written < piece.length) {
      const left = piece.length - written;
      const { bytesWritten } = await file.write(piece, written, left, offset + written);
      written += bytesWritten;
    }
  } finally {
    await file.close();
  }
}
