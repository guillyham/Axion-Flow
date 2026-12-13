// The worker's side of backups (backups design, "Running it" and "Commands and events"): claiming
// a backup to make (one asked for by hand, or a scheduled time not yet run), finishing it, giving
// up on one whose worker stopped, each copy's attempts, and keeping only the newest backups. Only
// the system runs these.
import { backupCopies, backupRuns, companyBackupSettings, events, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import {
  dailySchedule,
  eventsOf,
  insertFinishedBackup,
  KEY_A,
  KEY_B,
  newBackupCompany,
  NOW,
  OTHER_SERVER_ID,
  refusalOf,
  runAs,
  s3Settings,
  SERVER_ID,
  sftpSettings,
  type BackupCompany,
} from '../test/backup-fixtures.js';
import {
  claimBackupCopy,
  claimBackupRun,
  failExpiredBackupRuns,
  finishBackupCopy,
  finishBackupRun,
  pruneBackups,
  renewBackupRunLease,
} from './backup-runs.js';
import {
  deleteBackup,
  readBackupOverview,
  removeBackupDestination,
  requestBackupRun,
  saveBackupDestination,
  saveBackupSettings,
} from './backups.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop();
});

const MINUTE = 60_000;
const LEASE_UNTIL = new Date(NOW.getTime() + 10 * MINUTE);
/** Today's 02:30, and yesterday's. */
const TODAYS_SLOT = new Date('2026-12-13T02:30:00.000Z');
const YESTERDAYS_SLOT = new Date('2026-12-12T02:30:00.000Z');

const goodOutcome = {
  status: 'succeeded',
  fileName: 'axion-flow-backup-2026-12-13-0230.tar',
  sizeBytes: 123_456,
  sha256: 'cd'.repeat(32),
} as const;

async function runRowOf(id: string) {
  const [row] = await db.select().from(backupRuns).where(eq(backupRuns.id, id));
  return row!;
}

async function settingsRowOf(companyId: string) {
  const [row] = await db
    .select()
    .from(companyBackupSettings)
    .where(eq(companyBackupSettings.companyId, companyId));
  return row!;
}

async function copiesOf(runId: string) {
  return db
    .select()
    .from(backupCopies)
    .where(eq(backupCopies.runId, runId))
    .orderBy(asc(backupCopies.destinationId));
}

/** A company with daily backups switched on under KEY_A. */
async function companyWithBackups(): Promise<BackupCompany> {
  const company = await newBackupCompany(db);
  await runAs(db, company.admin, saveBackupSettings, dailySchedule);
  return company;
}

async function addDestination(company: BackupCompany, settings: object) {
  const destination = await runAs(db, company.admin, saveBackupDestination, {
    mode: 'create',
    id: newId(),
    settings,
    secret: { kind: 'keep' },
  });
  return destination.id;
}

/** Claims today's slot and returns the running backup. */
async function runningBackup(company: BackupCompany) {
  const run = await runAs(db, company.system, claimBackupRun, {
    companyId: company.companyId,
    installationId: SERVER_ID,
    scheduledSlotAt: TODAYS_SLOT,
    leaseUntil: LEASE_UNTIL,
  });
  return run!;
}

describe('claiming a backup to make', () => {
  test('only the system claims: an Administrador is refused', async () => {
    const company = await companyWithBackups();

    const claim = runAs(db, company.admin, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      leaseUntil: LEASE_UNTIL,
    });

    expect(await refusalOf(claim)).toEqual({ code: 'forbidden', status: 403 });
  });

  test('a backup asked for by hand starts first, under the key saved now, leaving the slot', async () => {
    const company = await companyWithBackups();
    const queued = await runAs(db, company.admin, requestBackupRun, { installationId: SERVER_ID });

    const claimed = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      scheduledSlotAt: TODAYS_SLOT,
      leaseUntil: LEASE_UNTIL,
    });

    expect(claimed).toMatchObject({
      id: queued.id,
      status: 'running',
      startedAt: NOW,
      leaseUntil: LEASE_UNTIL,
      publicKey: KEY_A,
    });
    const [event] = await eventsOf(db, company.companyId, 'backup.started');
    expect(event).toMatchObject({ entityType: 'backup', entityId: queued.id, actorType: 'system' });
    expect(event!.payload).toEqual({
      trigger: 'manual',
      includesDatabase: true,
      includesFiles: true,
      publicKey: KEY_A,
      scheduledSlotAt: null,
    });
    expect((await settingsRowOf(company.companyId)).lastScheduledSlotAt).toBeNull();
  });

  test('a system actor naming another company is refused', async () => {
    const company = await companyWithBackups();
    const other = await companyWithBackups();

    const claim = await refusalOf(
      runAs(db, company.system, claimBackupRun, {
        companyId: other.companyId,
        installationId: SERVER_ID,
        leaseUntil: LEASE_UNTIL,
      }),
    );
    const prune = await refusalOf(
      runAs(db, company.system, pruneBackups, { companyId: other.companyId, keep: 1 }),
    );

    expect(claim).toEqual({ code: 'forbidden', status: 403 });
    expect(prune).toEqual({ code: 'forbidden', status: 403 });
  });

  test('a scheduled time later than now is refused: the worker only claims slots that passed', async () => {
    const company = await companyWithBackups();

    const claim = runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      scheduledSlotAt: new Date(NOW.getTime() + MINUTE),
      leaseUntil: LEASE_UNTIL,
    });

    expect(await refusalOf(claim)).toEqual({ code: 'validation', status: 400 });
  });

  test('a backup asked for by hand runs while the schedule is off, as long as a key is saved', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, { ...dailySchedule, isEnabled: false });
    const queued = await runAs(db, company.admin, requestBackupRun, { installationId: SERVER_ID });

    const claimed = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      leaseUntil: LEASE_UNTIL,
    });

    expect(claimed).toMatchObject({ id: queued.id, status: 'running', publicKey: KEY_A });
  });

  test('with the key removed there is nothing to claim: the waiting backup failed with it', async () => {
    const company = await companyWithBackups();
    const queued = await runAs(db, company.admin, requestBackupRun, { installationId: SERVER_ID });
    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      isEnabled: false,
      publicKey: null,
    });

    const claimed = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      leaseUntil: LEASE_UNTIL,
    });

    expect(claimed).toBeNull();
    expect((await runRowOf(queued.id)).status).toBe('failed');
  });

  test('Fazer backup agora while a backup is running gives back the running one', async () => {
    const company = await companyWithBackups();
    const running = await runningBackup(company);

    const requested = await runAs(db, company.admin, requestBackupRun, {
      installationId: SERVER_ID,
    });

    expect(requested).toMatchObject({ id: running.id, status: 'running' });
    const queued = await db
      .select()
      .from(backupRuns)
      .where(and(eq(backupRuns.companyId, company.companyId), eq(backupRuns.status, 'queued')));
    expect(queued).toEqual([]);
    expect(await eventsOf(db, company.companyId, 'backup.requested')).toEqual([]);
  });

  test('a scheduled time not yet run starts a scheduled backup and is remembered', async () => {
    const company = await companyWithBackups();

    const claimed = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      scheduledSlotAt: TODAYS_SLOT,
      leaseUntil: LEASE_UNTIL,
    });

    expect(claimed).toMatchObject({
      trigger: 'schedule',
      status: 'running',
      requestedById: null,
      publicKey: KEY_A,
    });
    expect((await settingsRowOf(company.companyId)).lastScheduledSlotAt).toEqual(TODAYS_SLOT);
    const [event] = await eventsOf(db, company.companyId, 'backup.started');
    expect(event!.payload).toMatchObject({
      trigger: 'schedule',
      scheduledSlotAt: TODAYS_SLOT.toISOString(),
    });
  });

  test('a scheduled time runs once: the same or an older one starts nothing', async () => {
    const company = await companyWithBackups();
    const first = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: first.id, outcome: goodOutcome });

    const sameSlot = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      scheduledSlotAt: TODAYS_SLOT,
      leaseUntil: LEASE_UNTIL,
    });
    const olderSlot = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      scheduledSlotAt: YESTERDAYS_SLOT,
      leaseUntil: LEASE_UNTIL,
    });

    expect(sameSlot).toBeNull();
    expect(olderSlot).toBeNull();
  });

  test('one backup at a time: nothing starts while another is running', async () => {
    const company = await companyWithBackups();
    await runningBackup(company);
    await runAs(db, company.admin, requestBackupRun, { installationId: SERVER_ID });

    const claimed = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      leaseUntil: LEASE_UNTIL,
    });

    expect(claimed).toBeNull();
  });

  test('switched off, the schedule starts nothing', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, { ...dailySchedule, isEnabled: false });

    const claimed = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      scheduledSlotAt: TODAYS_SLOT,
      leaseUntil: LEASE_UNTIL,
    });

    expect(claimed).toBeNull();
  });

  test('without settings there is nothing to claim', async () => {
    const company = await newBackupCompany(db);

    const claimed = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      scheduledSlotAt: TODAYS_SLOT,
      leaseUntil: LEASE_UNTIL,
    });

    expect(claimed).toBeNull();
  });
});

describe('a database restored or copied from another server (ruling R21)', () => {
  async function recordAsAnotherServers(companyId: string) {
    await db
      .update(companyBackupSettings)
      .set({ installationId: OTHER_SERVER_ID })
      .where(eq(companyBackupSettings.companyId, companyId));
  }

  test('the first claim records this server, and leaves the settings’ save time', async () => {
    const company = await companyWithBackups();
    const savedAt = (await settingsRowOf(company.companyId)).updatedAt;

    await runAs(
      db,
      company.system,
      claimBackupRun,
      { companyId: company.companyId, installationId: SERVER_ID, leaseUntil: LEASE_UNTIL },
      new Date(NOW.getTime() + MINUTE),
    );

    const settings = await settingsRowOf(company.companyId);
    expect(settings.installationId).toBe(SERVER_ID);
    expect(settings.updatedAt).toEqual(savedAt);
  });

  test('settings of another server start nothing here, scheduled or asked for', async () => {
    const company = await companyWithBackups();
    const queued = await runAs(db, company.admin, requestBackupRun, { installationId: SERVER_ID });
    await recordAsAnotherServers(company.companyId);

    const claimed = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      scheduledSlotAt: TODAYS_SLOT,
      leaseUntil: LEASE_UNTIL,
    });

    expect(claimed).toBeNull();
    expect((await runRowOf(queued.id)).status).toBe('queued');
    const settings = await settingsRowOf(company.companyId);
    expect(settings).toMatchObject({ installationId: OTHER_SERVER_ID, lastScheduledSlotAt: null });
    expect(await eventsOf(db, company.companyId, 'backup.started')).toEqual([]);
  });

  test('a copy waiting since before the database was copied is never held here', async () => {
    const company = await companyWithBackups();
    const destinationId = await addDestination(company, s3Settings);
    const run = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: run.id, outcome: goodOutcome });
    await recordAsAnotherServers(company.companyId);

    const held = await runAs(db, company.system, claimBackupCopy, {
      runId: run.id,
      destinationId,
      installationId: SERVER_ID,
      holdUntil: new Date(NOW.getTime() + 60 * MINUTE),
    });

    expect(held).toBeNull();
    expect(await copiesOf(run.id)).toEqual([
      expect.objectContaining({ status: 'pending', attemptCount: 0, nextAttemptAt: NOW }),
    ]);
  });
});

describe('finishing a backup', () => {
  test('a good backup records its file and waits for a copy to each switched-on destination', async () => {
    const company = await companyWithBackups();
    const s3Id = await addDestination(company, s3Settings);
    await addDestination(company, { ...sftpSettings, isEnabled: false });
    const run = await runningBackup(company);
    const finishedAt = new Date(NOW.getTime() + 5 * MINUTE);

    const finished = await runAs(
      db,
      company.system,
      finishBackupRun,
      { id: run.id, outcome: goodOutcome },
      finishedAt,
    );

    expect(finished).toMatchObject({
      status: 'succeeded',
      finishedAt,
      fileName: goodOutcome.fileName,
      sizeBytes: 123_456,
      sha256: goodOutcome.sha256,
      leaseUntil: null,
    });
    expect(await copiesOf(run.id)).toEqual([
      expect.objectContaining({
        destinationId: s3Id,
        status: 'pending',
        attemptCount: 0,
        nextAttemptAt: finishedAt,
      }),
    ]);
    const [event] = await eventsOf(db, company.companyId, 'backup.succeeded');
    expect(event).toMatchObject({ entityType: 'backup', entityId: run.id });
    expect(event!.payload).toEqual({
      fileName: goodOutcome.fileName,
      sizeBytes: 123_456,
      sha256: goodOutcome.sha256,
    });
  });

  test('a failed backup records its error code and message, and nothing is copied', async () => {
    const company = await companyWithBackups();
    await addDestination(company, s3Settings);
    const run = await runningBackup(company);
    const outcome = {
      status: 'failed',
      errorCode: 'not_enough_space',
      errorMessage: 'Less free space than twice the last backup',
    } as const;

    await runAs(db, company.system, finishBackupRun, { id: run.id, outcome });

    expect(await runRowOf(run.id)).toMatchObject({
      status: 'failed',
      finishedAt: NOW,
      errorCode: 'not_enough_space',
      errorMessage: outcome.errorMessage,
      fileName: null,
    });
    expect(await copiesOf(run.id)).toEqual([]);
    const [event] = await eventsOf(db, company.companyId, 'backup.failed');
    expect(event!.payload).toEqual({
      errorCode: 'not_enough_space',
      errorMessage: outcome.errorMessage,
    });
  });

  test('finishing a good backup again with the same file (its answer was lost) returns it unchanged', async () => {
    const company = await companyWithBackups();
    await addDestination(company, s3Settings);
    const run = await runningBackup(company);
    const first = await runAs(db, company.system, finishBackupRun, {
      id: run.id,
      outcome: goodOutcome,
    });

    const again = await runAs(
      db,
      company.system,
      finishBackupRun,
      { id: run.id, outcome: goodOutcome },
      new Date(NOW.getTime() + MINUTE),
    );

    expect(again).toEqual(first);
    expect(await copiesOf(run.id)).toHaveLength(1);
    expect(await eventsOf(db, company.companyId, 'backup.succeeded')).toHaveLength(1);
  });

  test('finishing a good backup again with another file is left as it is', async () => {
    const company = await companyWithBackups();
    const run = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: run.id, outcome: goodOutcome });

    const again = await runAs(db, company.system, finishBackupRun, {
      id: run.id,
      outcome: { ...goodOutcome, sha256: 'ef'.repeat(32) },
    });

    expect(again).toBeNull();
    expect((await runRowOf(run.id)).sha256).toBe(goodOutcome.sha256);
  });

  test('a backup that is not running any more is left as it is', async () => {
    const company = await companyWithBackups();
    const run = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: run.id, outcome: goodOutcome });

    const again = await runAs(db, company.system, finishBackupRun, {
      id: run.id,
      outcome: { status: 'failed', errorCode: 'unexpected', errorMessage: 'Late answer' },
    });

    expect(again).toBeNull();
    expect((await runRowOf(run.id)).status).toBe('succeeded');
    expect(await eventsOf(db, company.companyId, 'backup.failed')).toEqual([]);
  });
});

describe('a worker that stopped mid-backup', () => {
  test('its backup fails as interrupted once the lease has run out, not before', async () => {
    const company = await companyWithBackups();
    const run = await runningBackup(company);

    const early = await runAs(db, company.system, failExpiredBackupRuns, { now: NOW });
    const late = await runAs(
      db,
      company.system,
      failExpiredBackupRuns,
      { now: new Date(LEASE_UNTIL.getTime() + MINUTE) },
      new Date(LEASE_UNTIL.getTime() + MINUTE),
    );

    expect(early).toEqual([]);
    expect(late.map((failed) => failed.id)).toEqual([run.id]);
    expect(await runRowOf(run.id)).toMatchObject({
      status: 'failed',
      finishedAt: new Date(LEASE_UNTIL.getTime() + MINUTE),
      errorCode: 'interrupted',
      leaseUntil: null,
    });
    const [event] = await eventsOf(db, company.companyId, 'backup.failed');
    expect(event).toMatchObject({ entityId: run.id });
    expect(event!.payload).toMatchObject({ errorCode: 'interrupted' });
  });
});

/** Every event of the company, any type: the bookkeeping commands below must add none. */
async function eventCountOf(companyId: string): Promise<number> {
  return (await db.select().from(events).where(eq(events.companyId, companyId))).length;
}

describe('a running backup keeps its lease while its worker works', () => {
  test('renewing moves the lease on, with no event: it is bookkeeping, not history', async () => {
    const company = await companyWithBackups();
    const run = await runningBackup(company);
    const before = await eventCountOf(company.companyId);
    const later = new Date(LEASE_UNTIL.getTime() + 5 * MINUTE);

    const renewed = await runAs(db, company.system, renewBackupRunLease, {
      id: run.id,
      leaseUntil: later,
    });

    expect(renewed).toMatchObject({ id: run.id, status: 'running', leaseUntil: later });
    expect((await runRowOf(run.id)).leaseUntil).toEqual(later);
    expect(await eventCountOf(company.companyId)).toBe(before);
  });

  test('a backup that is not running any more is not renewed: its worker must stop', async () => {
    const company = await companyWithBackups();
    const run = await runningBackup(company);
    const expiredAt = new Date(LEASE_UNTIL.getTime() + MINUTE);
    await runAs(db, company.system, failExpiredBackupRuns, { now: expiredAt }, expiredAt);

    const renewed = await runAs(db, company.system, renewBackupRunLease, {
      id: run.id,
      leaseUntil: new Date(expiredAt.getTime() + 10 * MINUTE),
    });

    expect(renewed).toBeNull();
    expect(await runRowOf(run.id)).toMatchObject({ status: 'failed', leaseUntil: null });
  });

  test('only the system renews: an Administrador is refused', async () => {
    const company = await companyWithBackups();
    const run = await runningBackup(company);

    const renew = runAs(db, company.admin, renewBackupRunLease, {
      id: run.id,
      leaseUntil: LEASE_UNTIL,
    });

    expect(await refusalOf(renew)).toEqual({ code: 'forbidden', status: 403 });
  });
});

describe('holding a copy while one worker makes its attempt', () => {
  async function backupWaitingForCopy() {
    const company = await companyWithBackups();
    const destinationId = await addDestination(company, s3Settings);
    const run = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: run.id, outcome: goodOutcome });
    return { company, destinationId, runId: run.id };
  }
  const HOLD_UNTIL = new Date(NOW.getTime() + 7 * 60 * MINUTE);

  test('a due copy is held until the time given, with no event, so no other worker takes it', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();
    const before = await eventCountOf(company.companyId);

    const held = await runAs(db, company.system, claimBackupCopy, {
      runId,
      installationId: SERVER_ID,
      destinationId,
      holdUntil: HOLD_UNTIL,
    });
    const second = await runAs(db, company.system, claimBackupCopy, {
      runId,
      installationId: SERVER_ID,
      destinationId,
      holdUntil: HOLD_UNTIL,
    });

    expect(held).toMatchObject({ status: 'pending', attemptCount: 0, nextAttemptAt: HOLD_UNTIL });
    expect(second).toBeNull();
    expect(await eventCountOf(company.companyId)).toBe(before);
  });

  test('a copy waiting for a later attempt is not held before its time', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();
    const nextAttemptAt = new Date(NOW.getTime() + MINUTE);
    await runAs(db, company.system, finishBackupCopy, {
      runId,
      destinationId,
      outcome: { status: 'failed', errorCode: 'timeout', errorMessage: 'Too slow' },
      nextAttemptAt,
    });

    const early = await runAs(db, company.system, claimBackupCopy, {
      runId,
      installationId: SERVER_ID,
      destinationId,
      holdUntil: HOLD_UNTIL,
    });
    const onTime = await runAs(
      db,
      company.system,
      claimBackupCopy,
      { runId, destinationId, installationId: SERVER_ID, holdUntil: HOLD_UNTIL },
      nextAttemptAt,
    );

    expect(early).toBeNull();
    expect(onTime).toMatchObject({ attemptCount: 1, nextAttemptAt: HOLD_UNTIL });
  });

  test('a copy given up (its backup deleted) is not held', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();
    await runAs(db, company.admin, deleteBackup, { id: runId });

    const held = await runAs(db, company.system, claimBackupCopy, {
      runId,
      installationId: SERVER_ID,
      destinationId,
      holdUntil: HOLD_UNTIL,
    });

    expect(held).toBeNull();
  });

  test('a hold that ends before now is the worker’s mistake', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();

    const claim = runAs(db, company.system, claimBackupCopy, {
      runId,
      installationId: SERVER_ID,
      destinationId,
      holdUntil: new Date(NOW.getTime() - MINUTE),
    });

    expect(await refusalOf(claim)).toEqual({ code: 'validation', status: 400 });
  });
});

describe('copying a backup to a destination', () => {
  async function backupWaitingForCopy() {
    const company = await companyWithBackups();
    const destinationId = await addDestination(company, s3Settings);
    const run = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: run.id, outcome: goodOutcome });
    return { company, destinationId, runId: run.id };
  }

  const timeout = {
    status: 'failed',
    errorCode: 'timeout',
    errorMessage: 'The destination did not answer in time',
  } as const;

  test('a copy that went through records its attempts', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();

    await runAs(db, company.system, finishBackupCopy, {
      runId,
      destinationId,
      outcome: { status: 'succeeded' },
    });

    expect(await copiesOf(runId)).toEqual([
      expect.objectContaining({
        status: 'succeeded',
        attemptCount: 1,
        finishedAt: NOW,
        nextAttemptAt: null,
      }),
    ]);
    const [event] = await eventsOf(db, company.companyId, 'backup.copy_succeeded');
    expect(event).toMatchObject({ entityType: 'backup', entityId: runId });
    expect(event!.payload).toEqual({ destinationId, attemptCount: 1 });
  });

  test('a failed attempt with another to come waits for it, and says when', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();
    const nextAttemptAt = new Date(NOW.getTime() + 5 * MINUTE);

    await runAs(db, company.system, finishBackupCopy, {
      runId,
      destinationId,
      outcome: timeout,
      nextAttemptAt,
    });

    expect(await copiesOf(runId)).toEqual([
      expect.objectContaining({
        status: 'pending',
        attemptCount: 1,
        nextAttemptAt,
        errorCode: 'timeout',
        finishedAt: null,
      }),
    ]);
    const [event] = await eventsOf(db, company.companyId, 'backup.copy_failed');
    expect(event!.payload).toEqual({
      destinationId,
      attemptCount: 1,
      errorCode: 'timeout',
      errorMessage: timeout.errorMessage,
      nextAttemptAt: nextAttemptAt.toISOString(),
    });
  });

  test('the last failed attempt gives the copy up', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();

    await runAs(db, company.system, finishBackupCopy, { runId, destinationId, outcome: timeout });

    expect(await copiesOf(runId)).toEqual([
      expect.objectContaining({ status: 'failed', attemptCount: 1, finishedAt: NOW }),
    ]);
    const [event] = await eventsOf(db, company.companyId, 'backup.copy_failed');
    expect(event!.payload).toMatchObject({ nextAttemptAt: null });
  });

  test('a copy that went through has no next attempt: one given is refused', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();

    const finish = runAs(db, company.system, finishBackupCopy, {
      runId,
      destinationId,
      outcome: { status: 'succeeded' },
      nextAttemptAt: new Date(NOW.getTime() + MINUTE),
    });

    expect(await refusalOf(finish)).toEqual({ code: 'validation', status: 400 });
    expect((await copiesOf(runId))[0]!.status).toBe('pending');
  });

  test('an attempt that did not count (the worker stopped) keeps the attempts as they were', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();
    const interrupted = {
      status: 'failed',
      errorCode: 'interrupted',
      errorMessage: 'The worker stopped during the copy',
    } as const;

    await runAs(db, company.system, finishBackupCopy, {
      runId,
      destinationId,
      outcome: interrupted,
      nextAttemptAt: NOW,
      countsAsAttempt: false,
    });

    expect(await copiesOf(runId)).toEqual([
      expect.objectContaining({
        status: 'pending',
        attemptCount: 0,
        nextAttemptAt: NOW,
        errorCode: 'interrupted',
      }),
    ]);
    const [event] = await eventsOf(db, company.companyId, 'backup.copy_failed');
    expect(event!.payload).toMatchObject({ attemptCount: 0, errorCode: 'interrupted' });
  });

  test('a copy given up without an attempt (its destination switched off) keeps its attempts', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();

    await runAs(db, company.system, finishBackupCopy, {
      runId,
      destinationId,
      outcome: {
        status: 'failed',
        errorCode: 'destination_disabled',
        errorMessage: 'The destination was switched off',
      },
      countsAsAttempt: false,
    });

    expect(await copiesOf(runId)).toEqual([
      expect.objectContaining({
        status: 'failed',
        attemptCount: 0,
        errorCode: 'destination_disabled',
      }),
    ]);
  });

  test('a copy given up already is left as it is', async () => {
    const { company, destinationId, runId } = await backupWaitingForCopy();
    await runAs(db, company.system, finishBackupCopy, { runId, destinationId, outcome: timeout });

    const again = await runAs(db, company.system, finishBackupCopy, {
      runId,
      destinationId,
      outcome: { status: 'succeeded' },
    });

    expect(again).toBeNull();
    expect(await eventsOf(db, company.companyId, 'backup.copy_succeeded')).toEqual([]);
  });
});

describe('keeping only the newest backups', () => {
  test('marks the good backups past the newest N as removed by retention', async () => {
    const company = await companyWithBackups();
    const oldest = await insertFinishedBackup(
      db,
      company.companyId,
      new Date(NOW.getTime() - 3 * MINUTE),
    );
    const middle = await insertFinishedBackup(
      db,
      company.companyId,
      new Date(NOW.getTime() - 2 * MINUTE),
    );
    const newest = await insertFinishedBackup(
      db,
      company.companyId,
      new Date(NOW.getTime() - MINUTE),
    );

    const pruned = await runAs(db, company.system, pruneBackups, {
      companyId: company.companyId,
      keep: 2,
    });

    expect(pruned.map((run) => run.id)).toEqual([oldest.id]);
    expect(await runRowOf(oldest.id)).toMatchObject({
      deletedAt: NOW,
      deletedById: null,
      deleteReason: 'retention',
    });
    expect((await runRowOf(middle.id)).deletedAt).toBeNull();
    expect((await runRowOf(newest.id)).deletedAt).toBeNull();
    const [event] = await eventsOf(db, company.companyId, 'backup.deleted');
    expect(event).toMatchObject({ entityId: oldest.id, actorType: 'system' });
    expect(event!.payload).toEqual({ fileName: oldest.fileName, reason: 'retention' });
  });

  test('a backup removed by retention gives up its copies still waiting', async () => {
    const company = await companyWithBackups();
    const destinationId = await addDestination(company, s3Settings);
    const older = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: older.id, outcome: goodOutcome });
    await insertFinishedBackup(db, company.companyId, new Date(NOW.getTime() + 2 * MINUTE));

    await runAs(db, company.system, pruneBackups, { companyId: company.companyId, keep: 1 });

    expect(await copiesOf(older.id)).toEqual([
      expect.objectContaining({
        status: 'failed',
        errorCode: 'backup_deleted',
        finishedAt: NOW,
        nextAttemptAt: null,
      }),
    ]);
    const [event] = await eventsOf(db, company.companyId, 'backup.copy_failed');
    expect(event).toMatchObject({ entityId: older.id });
    expect(event!.payload).toMatchObject({
      destinationId,
      attemptCount: 0,
      errorCode: 'backup_deleted',
      nextAttemptAt: null,
    });
  });

  test('backups deleted by hand do not count among those kept', async () => {
    const company = await companyWithBackups();
    const older = await insertFinishedBackup(
      db,
      company.companyId,
      new Date(NOW.getTime() - 2 * MINUTE),
    );
    const deletedByHand = await insertFinishedBackup(
      db,
      company.companyId,
      new Date(NOW.getTime() - MINUTE),
    );
    await db
      .update(backupRuns)
      .set({ deletedAt: NOW, deleteReason: 'by_hand' })
      .where(eq(backupRuns.id, deletedByHand.id));

    const pruned = await runAs(db, company.system, pruneBackups, {
      companyId: company.companyId,
      keep: 1,
    });

    expect(pruned).toEqual([]);
    expect((await runRowOf(older.id)).deletedAt).toBeNull();
  });
});

describe('a changed key (Review Focus 4)', () => {
  test('each backup keeps the public key it was made with after the key changes', async () => {
    const company = await companyWithBackups();
    const underKeyA = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: underKeyA.id, outcome: goodOutcome });

    await runAs(db, company.admin, saveBackupSettings, { ...dailySchedule, publicKey: KEY_B });
    await runAs(db, company.admin, requestBackupRun, { installationId: SERVER_ID });
    const underKeyB = await runAs(db, company.system, claimBackupRun, {
      companyId: company.companyId,
      installationId: SERVER_ID,
      leaseUntil: LEASE_UNTIL,
    });
    await runAs(db, company.system, finishBackupRun, {
      id: underKeyB!.id,
      outcome: { ...goodOutcome, fileName: 'axion-flow-backup-2026-12-13-1200.tar' },
    });

    expect((await runRowOf(underKeyA.id)).publicKey).toBe(KEY_A);
    expect((await runRowOf(underKeyB!.id)).publicKey).toBe(KEY_B);
    const overview = await readBackupOverview(db, company.companyId, SERVER_ID);
    const keyOf = new Map(overview.runs.map((run) => [run.id, run.publicKey]));
    expect(keyOf.get(underKeyA.id)).toBe(KEY_A);
    expect(keyOf.get(underKeyB!.id)).toBe(KEY_B);
  });
});

describe('copies of a removed destination', () => {
  test('go with it; finishing such a copy afterwards changes nothing', async () => {
    const company = await companyWithBackups();
    const destinationId = await addDestination(company, s3Settings);
    const run = await runningBackup(company);
    await runAs(db, company.system, finishBackupRun, { id: run.id, outcome: goodOutcome });
    await runAs(db, company.admin, removeBackupDestination, { id: destinationId });

    const finished = await runAs(db, company.system, finishBackupCopy, {
      runId: run.id,
      destinationId,
      outcome: { status: 'succeeded' },
    });

    expect(finished).toBeNull();
  });
});
