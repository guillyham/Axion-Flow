// The restore program's one restore at a time, from the first byte of the file to the app open
// again (restore design, 2026-12-16). Where it is goes to a file (restore/restore-state.ts) at
// every turn, and `recover` goes on from it after a restart. The parts' one-time keys are only
// ever in memory: after a restart the browser sends them again, or the person begins again.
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
import { eq, sql } from 'drizzle-orm';
import { errorLogSerializer } from '@rr/api/src/http/log.js';
import type { RestoreActions } from '@rr/api/src/restore/restore-actions.js';
import { filesNotIn, removeFiles } from '@rr/api/src/restore/restore-files.js';
import { RestoreRefusal } from '@rr/api/src/restore/restore-refusal.js';
import {
  readStoredRestore,
  removeUpload,
  storeRestore,
  uploadPathOf,
  type RestoringPerson,
  type StoredRestore,
} from '@rr/api/src/restore/restore-state.js';
import { checkBackup, type FileKeys } from './check-backup.js';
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
  #isReceiving = false;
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

  async beginUpload(body: StartRestoreUploadBody): Promise<RestoreStateResponse> {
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

  async receivePiece(id: string, offset: number, piece: Buffer): Promise<RestoreStateResponse> {
    const { receivedBytes, sizeBytes } = this.#stateOf(id, ['uploading']);
    const isNext = offset === receivedBytes && offset + piece.length <= sizeBytes;
    if (!isNext || this.#isReceiving)
      throw new AppError('restore_piece_misplaced', 409, { receivedBytes });
    this.#isReceiving = true;
    try {
      // Counted only once whole: a piece cut short is written over by the next try.
      await writeAt(uploadPathOf(this.deps.config.backupsDir), offset, piece);
      await this.#change({ receivedBytes: offset + piece.length });
    } finally {
      this.#isReceiving = false;
    }
    return this.#stored!.state;
  }

  async check(id: string, body: CheckRestoreBody): Promise<RestoreStateResponse> {
    const state = this.#stateOf(id, ['uploading', 'refused', 'ready']);
    if (state.receivedBytes !== state.sizeBytes)
      throw new AppError('restore_piece_misplaced', 409, { receivedBytes: state.receivedBytes });
    this.#keys = new Map(
      body.fileKeys.map(({ part, fileKey }) => [part, Buffer.from(fileKey, 'base64')]),
    );
    await this.#change({ phase: 'checking', percent: 0, overview: null, refusal: null });
    this.working = this.#checkInBackground();
    return this.#stored!.state;
  }

  async #checkInBackground(): Promise<void> {
    const path = uploadPathOf(this.deps.config.backupsDir);
    try {
      const overview = await checkBackup(this.deps, path, this.#keys, (percent) => {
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

  async start(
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

    // Read again after the wait: of two people starting at once, the second finds it running.
    const state = this.#stateOf(id, ['ready']);
    const makesSafetyBackup = body.includesDatabase && state.overview!.makesSafetyBackup;
    const stages: RestoreStage[] = [];
    if (makesSafetyBackup) stages.push('safety_backup');
    if (body.includesFiles) stages.push('files');
    if (body.includesDatabase) stages.push('database');
    stages.push('finishing');
    const token = randomBytes(32).toString('hex');
    this.#stored!.run = {
      startedAt: this.deps.now().toISOString(),
      startedBy: person,
      tokenHash: hashOf(token),
      includesDatabase: body.includesDatabase,
      includesFiles: body.includesFiles,
      grantsSql: null,
      keptRuns: [],
      transactionId: null,
    };
    this.#stored!.isClosed = true;
    await this.#change({ phase: 'running', stages, stage: stages[0]!, percent: null });
    this.deps.logger.info('a restore started', { restoreId: id, stages });
    this.working = this.#runInBackground(makesSafetyBackup);
    return { token };
  }

  async #runInBackground(makesSafetyBackup: boolean): Promise<void> {
    const run = this.#stored!.run!;
    const progress = {
      stage: (stage: RestoreStage) => this.#change({ stage, percent: null }),
      percent: (percent: number | null) => {
        this.#stored!.state.percent = percent;
      },
      save: async (changes: Partial<typeof run>) => {
        Object.assign(run, changes);
        await this.#store();
      },
      safetyBackup: (safetyBackupFileName: string) => this.#change({ safetyBackupFileName }),
    };
    try {
      await delay(this.deps.closeWaitMs, undefined, { signal: this.deps.signal });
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
    if (await this.#wasCommitted()) return await this.#finish();
    const failure = error instanceof RestoreFailure ? error.code : 'database_failed';
    await this.#reopen('failed', failure);
  }

  /** Whether the transaction that replaces the database went through. */
  async #wasCommitted(): Promise<boolean> {
    const transactionId = this.#stored?.run?.transactionId;
    if (!transactionId) return false;
    for (;;) {
      const { rows } = await this.deps.db.execute<{ status: string | null }>(
        sql`SELECT pg_xact_status(${transactionId}::xid8) AS status`,
      );
      if (rows[0]?.status !== 'in progress') return rows[0]?.status === 'committed';
      await delay(1000, undefined, { signal: this.deps.signal });
    }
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
    for (const waitMs of [...this.deps.finishRetryWaitsMs, null]) {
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
        if (waitMs === null) break;
        await delay(waitMs, undefined, { signal: this.deps.signal }).catch(() => undefined);
      }
    }
    // The backup's data is in but not ready for people: the app stays closed, and the next start
    // of this program tries again.
    await this.#change({ phase: 'failed', failure: 'finishing_failed' });
  }

  async #reopen(phase: 'succeeded' | 'failed', failure: RestoreFailureCode | null): Promise<void> {
    this.#keys.clear();
    await removeUpload(this.deps.config.backupsDir);
    this.#stored!.isClosed = false;
    await this.#change({ phase, failure, percent: null });
  }

  async discard(id: string): Promise<void> {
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
    this.#stored = await readStoredRestore(this.deps.config.backupsDir);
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
    this.deps.logger.warn('the program stopped during a restore; nothing was replaced', {
      restoreId: stored.state.id,
    });
    const { filesDir } = this.deps.config;
    const halfWritten = (await filesNotIn(filesDir, new Set())).filter((name) =>
      name.includes('.'),
    );
    await removeFiles(filesDir, halfWritten);
    await this.#reopen('failed', 'interrupted');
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

  async #change(changes: Partial<RestoreStateResponse>): Promise<void> {
    Object.assign(this.#stored!.state, changes);
    await this.#store();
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
