// Configurações › Backup, the administrator's side (backups design, "Commands and events" and
// "Alerts"): the settings, the destinations and their secrets, "Fazer backup agora", Excluir and
// Baixar, what the tab reads, and the top bar's "!". Only an Administrador reaches any of it.
import {
  backupCopies,
  backupDestinations,
  backupRuns,
  companyBackupSettings,
  type Db,
} from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { defaultBackupSettings, newId } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { encryptSecret, secretContext } from '../secrets.js';
import {
  dailySchedule,
  eventsOf,
  FINGERPRINT_A,
  FINGERPRINT_B,
  insertFinishedBackup,
  KEY_A,
  KEY_A_MISTYPED,
  KEY_B,
  newBackupCompany,
  NOW,
  OTHER_SERVER_ID,
  refusalOf,
  runAs,
  s3Settings,
  SERVER_ID,
  sftpSettings,
  TEST_SECRETS_KEY,
  type BackupCompany,
} from '../test/backup-fixtures.js';
import {
  adoptBackupInstallation,
  backupProblemOf,
  deleteBackup,
  readBackupOverview,
  recordBackupDownload,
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

const HOUR = 3_600_000;

function hoursAfter(moment: Date, hours: number): Date {
  return new Date(moment.getTime() + hours * HOUR);
}

async function settingsRowOf(companyId: string) {
  const [row] = await db
    .select()
    .from(companyBackupSettings)
    .where(eq(companyBackupSettings.companyId, companyId));
  return row ?? null;
}

async function destinationRowOf(id: string) {
  const [row] = await db.select().from(backupDestinations).where(eq(backupDestinations.id, id));
  return row ?? null;
}

async function runRowOf(id: string) {
  const [row] = await db.select().from(backupRuns).where(eq(backupRuns.id, id));
  return row ?? null;
}

/** An encrypted secret as the route makes it, for the destination it belongs to. */
function encryptedFor(destinationId: string, secret = 'segredo-de-teste') {
  return encryptSecret(
    secret,
    TEST_SECRETS_KEY,
    secretContext.backupDestinationSecret(destinationId),
  );
}

/** Saves a new destination with a secret, as the route does; returns its id and stored secret. */
async function createDestination(company: BackupCompany, settings: object = s3Settings) {
  const id = newId();
  const encrypted = encryptedFor(id);
  await runAs(db, company.admin, saveBackupDestination, {
    mode: 'create',
    id,
    settings,
    secret: { kind: 'replace', encrypted },
  });
  return { id, encrypted };
}

describe('saving the backup settings', () => {
  test('a first save stores the schedule and records every field, and that a key was set', async () => {
    const company = await newBackupCompany(db);

    const saved = await runAs(db, company.admin, saveBackupSettings, dailySchedule);

    expect(saved).toMatchObject({ isSaved: true, isEnabled: true, scheduleTimeOfDay: '02:30' });
    expect(await settingsRowOf(company.companyId)).toMatchObject({
      isEnabled: true,
      scheduleWeekDays: dailySchedule.scheduleWeekDays,
      scheduleTimeOfDay: '02:30:00',
      keepBackupCount: 14,
      publicKey: KEY_A,
    });
    const [event] = await eventsOf(db, company.companyId, 'backup.settings_saved');
    expect(event).toMatchObject({ entityType: 'company', entityId: company.companyId });
    expect(event!.payload).toEqual({
      isFirstSave: true,
      before: {},
      after: {
        isEnabled: true,
        scheduleWeekDays: dailySchedule.scheduleWeekDays,
        scheduleTimeOfDay: '02:30',
        keepBackupCount: 14,
        includesDatabase: true,
        includesFiles: true,
      },
      publicKey: 'added',
    });
  });

  test('switching backups on with no key saved is refused with public_key_required', async () => {
    const company = await newBackupCompany(db);
    const withoutKey = { ...dailySchedule, publicKey: undefined };

    const refusal = await refusalOf(runAs(db, company.admin, saveBackupSettings, withoutKey));

    expect(refusal).toEqual({ code: 'public_key_required', status: 422 });
    expect(await settingsRowOf(company.companyId)).toBeNull();
  });

  test('a pasted key whose checksum fails is refused with public_key_invalid, and nothing is saved', async () => {
    const company = await newBackupCompany(db);
    const mistyped = { ...dailySchedule, publicKey: KEY_A_MISTYPED };

    const refusal = await refusalOf(runAs(db, company.admin, saveBackupSettings, mistyped));

    expect(refusal).toEqual({ code: 'public_key_invalid', status: 422 });
    expect(await settingsRowOf(company.companyId)).toBeNull();
  });

  test('switching on while removing the key is refused before it reaches the database', async () => {
    const company = await newBackupCompany(db);
    const removingKey = { ...dailySchedule, publicKey: null };

    const refusal = await refusalOf(runAs(db, company.admin, saveBackupSettings, removingKey));

    expect(refusal).toEqual({ code: 'validation', status: 400 });
  });

  test('saving the same settings again records nothing, whatever the order of the days', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      scheduleWeekDays: ['monday', 'friday'],
    });

    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      scheduleWeekDays: ['friday', 'monday'],
      publicKey: undefined,
    });

    expect(await eventsOf(db, company.companyId, 'backup.settings_saved')).toHaveLength(1);
    expect((await settingsRowOf(company.companyId))!.scheduleWeekDays).toEqual([
      'monday',
      'friday',
    ]);
  });

  test('a later save records only what changed, and whether the key changed', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);

    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      keepBackupCount: 30,
      publicKey: KEY_B,
    });

    const [, event] = await eventsOf(db, company.companyId, 'backup.settings_saved');
    expect(event!.payload).toEqual({
      isFirstSave: false,
      before: { keepBackupCount: 14 },
      after: { keepBackupCount: 30 },
      publicKey: 'changed',
    });
    expect((await settingsRowOf(company.companyId))!.publicKey).toBe(KEY_B);
  });

  test('removing the key fails every backup still waiting, since nothing could encrypt it', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    const queued = await runAs(db, company.admin, requestBackupRun, {});

    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      isEnabled: false,
      publicKey: null,
    });

    expect(await runRowOf(queued.id)).toMatchObject({
      status: 'failed',
      finishedAt: NOW,
      errorCode: 'public_key_required',
    });
    const [event] = await eventsOf(db, company.companyId, 'backup.failed');
    expect(event).toMatchObject({ entityType: 'backup', entityId: queued.id });
    expect(event!.payload).toMatchObject({ errorCode: 'public_key_required' });
  });

  test('a new key leaves a waiting backup waiting', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    const queued = await runAs(db, company.admin, requestBackupRun, {});

    await runAs(db, company.admin, saveBackupSettings, { ...dailySchedule, publicKey: KEY_B });

    expect((await runRowOf(queued.id))!.status).toBe('queued');
    expect(await eventsOf(db, company.companyId, 'backup.failed')).toEqual([]);
  });

  test('a key added to settings saved without one reads as set, and removing it as removed', async () => {
    const company = await newBackupCompany(db);
    const switchedOff = { ...dailySchedule, isEnabled: false, publicKey: undefined };
    await runAs(db, company.admin, saveBackupSettings, switchedOff);

    await runAs(db, company.admin, saveBackupSettings, { ...switchedOff, publicKey: KEY_A });
    await runAs(db, company.admin, saveBackupSettings, { ...switchedOff, publicKey: null });

    const saves = await eventsOf(db, company.companyId, 'backup.settings_saved');
    expect(saves.map((event) => (event.payload as { publicKey: string }).publicKey)).toEqual([
      'unchanged',
      'added',
      'removed',
    ]);
    expect((await settingsRowOf(company.companyId))!.publicKey).toBeNull();
  });
});

describe('saving a backup destination', () => {
  test('a new S3 destination keeps its secret encrypted, and its event says only that it changed', async () => {
    const company = await newBackupCompany(db);
    const id = newId();
    const encrypted = encryptedFor(id);

    const saved = await runAs(db, company.admin, saveBackupDestination, {
      mode: 'create',
      id,
      settings: s3Settings,
      secret: { kind: 'replace', encrypted },
    });

    expect(saved).toMatchObject({
      id,
      kind: 's3',
      hasSecret: true,
      s3Bucket: 'backups-da-empresa',
    });
    expect(JSON.stringify(saved)).not.toContain(encrypted);
    expect(await destinationRowOf(id)).toMatchObject({
      companyId: company.companyId,
      secretEncrypted: encrypted,
      sftpHost: null,
    });
    const [event] = await eventsOf(db, company.companyId, 'backup.destination_saved');
    expect(event).toMatchObject({ entityType: 'company', entityId: company.companyId });
    expect(event!.payload).toMatchObject({
      destinationId: id,
      kind: 's3',
      name: 'Arquivo na nuvem',
      isNew: true,
      before: {},
      after: { s3Bucket: 'backups-da-empresa', sftpHost: null },
      secret: 'changed',
    });
    expect(JSON.stringify(event!.payload)).not.toContain(encrypted);
  });

  test('a second destination of the same kind is refused with destination_exists', async () => {
    const company = await newBackupCompany(db);
    await createDestination(company, s3Settings);

    const second = runAs(db, company.admin, saveBackupDestination, {
      mode: 'create',
      id: newId(),
      settings: { ...s3Settings, name: 'Outro bucket' },
      secret: { kind: 'keep' },
    });

    expect(await refusalOf(second)).toEqual({ code: 'destination_exists', status: 409 });
  });

  test('one S3 and one SFTP destination may live side by side', async () => {
    const company = await newBackupCompany(db);
    await createDestination(company, s3Settings);

    await createDestination(company, sftpSettings);

    const rows = await db
      .select()
      .from(backupDestinations)
      .where(eq(backupDestinations.companyId, company.companyId));
    expect(rows.map((row) => row.kind).sort()).toEqual(['s3', 'sftp']);
  });

  test('creating a destination under an id that exists is refused', async () => {
    const company = await newBackupCompany(db);
    const { id } = await createDestination(company, s3Settings);

    const again = runAs(db, company.admin, saveBackupDestination, {
      mode: 'create',
      id,
      settings: sftpSettings,
      secret: { kind: 'keep' },
    });

    expect(await refusalOf(again)).toEqual({ code: 'conflict', status: 409 });
  });

  test('updating a destination that does not exist is not_found', async () => {
    const company = await newBackupCompany(db);

    const update = runAs(db, company.admin, saveBackupDestination, {
      mode: 'update',
      id: newId(),
      settings: s3Settings,
      secret: { kind: 'keep' },
    });

    expect(await refusalOf(update)).toEqual({ code: 'not_found', status: 404 });
  });

  test('a destination keeps its kind', async () => {
    const company = await newBackupCompany(db);
    const { id } = await createDestination(company, s3Settings);

    const update = runAs(db, company.admin, saveBackupDestination, {
      mode: 'update',
      id,
      settings: sftpSettings,
      secret: { kind: 'keep' },
    });

    expect(await refusalOf(update)).toEqual({ code: 'conflict', status: 409 });
  });

  test('saving the same destination again records nothing', async () => {
    const company = await newBackupCompany(db);
    const { id } = await createDestination(company, s3Settings);

    await runAs(db, company.admin, saveBackupDestination, {
      mode: 'update',
      id,
      settings: s3Settings,
      secret: { kind: 'keep' },
    });

    expect(await eventsOf(db, company.companyId, 'backup.destination_saved')).toHaveLength(1);
  });

  test('a rename records the name before and after and keeps the saved secret', async () => {
    const company = await newBackupCompany(db);
    const { id, encrypted } = await createDestination(company, s3Settings);

    await runAs(db, company.admin, saveBackupDestination, {
      mode: 'update',
      id,
      settings: { ...s3Settings, name: 'Bucket da matriz' },
      secret: { kind: 'keep' },
    });

    const [, event] = await eventsOf(db, company.companyId, 'backup.destination_saved');
    expect(event!.payload).toEqual({
      destinationId: id,
      kind: 's3',
      name: 'Bucket da matriz',
      isNew: false,
      before: { name: 'Arquivo na nuvem' },
      after: { name: 'Bucket da matriz' },
      secret: 'unchanged',
    });
    expect((await destinationRowOf(id))!.secretEncrypted).toBe(encrypted);
  });

  test('removing the secret records it as removed', async () => {
    const company = await newBackupCompany(db);
    const { id } = await createDestination(company, s3Settings);

    const saved = await runAs(db, company.admin, saveBackupDestination, {
      mode: 'update',
      id,
      settings: s3Settings,
      secret: { kind: 'remove' },
    });

    expect(saved.hasSecret).toBe(false);
    const [, event] = await eventsOf(db, company.companyId, 'backup.destination_saved');
    expect(event!.payload).toMatchObject({ before: {}, after: {}, secret: 'removed' });
  });

  test('moving an S3 destination to another bucket or endpoint needs the secret typed again', async () => {
    const company = await newBackupCompany(db);
    const { id } = await createDestination(company, s3Settings);
    const keepSecret = { mode: 'update', id, secret: { kind: 'keep' } };

    const otherBucket = await refusalOf(
      runAs(db, company.admin, saveBackupDestination, {
        ...keepSecret,
        settings: { ...s3Settings, s3Bucket: 'outro-bucket' },
      }),
    );
    const otherEndpoint = await refusalOf(
      runAs(db, company.admin, saveBackupDestination, {
        ...keepSecret,
        settings: { ...s3Settings, s3Endpoint: 'https://outro.example.test' },
      }),
    );
    const typedAgain = await runAs(db, company.admin, saveBackupDestination, {
      ...keepSecret,
      settings: { ...s3Settings, s3Bucket: 'outro-bucket' },
      secret: { kind: 'replace', encrypted: encryptedFor(id, 'segredo-novo') },
    });

    expect(otherBucket).toEqual({ code: 'secret_required', status: 422 });
    expect(otherEndpoint).toEqual({ code: 'secret_required', status: 422 });
    expect(typedAgain).toMatchObject({ s3Bucket: 'outro-bucket', hasSecret: true });
  });

  test('moving an SFTP destination to another port or login needs the secret typed again', async () => {
    const company = await newBackupCompany(db);
    const { id } = await createDestination(company, sftpSettings);
    const keepSecret = { mode: 'update', id, secret: { kind: 'keep' } };

    const otherPort = await refusalOf(
      runAs(db, company.admin, saveBackupDestination, {
        ...keepSecret,
        settings: { ...sftpSettings, sftpPort: 2222 },
      }),
    );
    const otherLogin = await refusalOf(
      runAs(db, company.admin, saveBackupDestination, {
        ...keepSecret,
        settings: { ...sftpSettings, sftpUsername: 'outra-pessoa' },
      }),
    );

    expect(otherPort).toEqual({ code: 'secret_required', status: 422 });
    expect(otherLogin).toEqual({ code: 'secret_required', status: 422 });
  });

  test('moving an SFTP destination to another host forgets the pinned key unless one is given', async () => {
    const company = await newBackupCompany(db);
    const { id } = await createDestination(company, sftpSettings);
    const { sftpHostKeySha256: _pinned, ...withoutFingerprint } = sftpSettings;

    const moved = await runAs(db, company.admin, saveBackupDestination, {
      mode: 'update',
      id,
      settings: { ...withoutFingerprint, sftpHost: 'nas2.example.test' },
      secret: { kind: 'replace', encrypted: encryptedFor(id) },
    });
    const movedAndPinned = await runAs(db, company.admin, saveBackupDestination, {
      mode: 'update',
      id,
      settings: {
        ...sftpSettings,
        sftpHost: 'nas3.example.test',
        sftpHostKeySha256: FINGERPRINT_B,
      },
      secret: { kind: 'replace', encrypted: encryptedFor(id) },
    });

    expect(moved).toMatchObject({ sftpHost: 'nas2.example.test', sftpHostKeySha256: null });
    expect(movedAndPinned).toMatchObject({ sftpHostKeySha256: FINGERPRINT_B });
  });

  test('on the same host, a fingerprint left out keeps the pinned one', async () => {
    const company = await newBackupCompany(db);
    const { id } = await createDestination(company, sftpSettings);
    const { sftpHostKeySha256: _pinned, ...withoutFingerprint } = sftpSettings;

    const saved = await runAs(db, company.admin, saveBackupDestination, {
      mode: 'update',
      id,
      settings: { ...withoutFingerprint, name: 'NAS da matriz' },
      secret: { kind: 'keep' },
    });

    expect(saved).toMatchObject({ name: 'NAS da matriz', sftpHostKeySha256: FINGERPRINT_A });
  });
});

describe('removing a backup destination', () => {
  test('deletes it with its copies and records its settings, never its secret', async () => {
    const company = await newBackupCompany(db);
    const { id, encrypted } = await createDestination(company, sftpSettings);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);
    await db
      .insert(backupCopies)
      .values({ runId: backup.id, destinationId: id, status: 'pending' });

    await runAs(db, company.admin, removeBackupDestination, { id });

    expect(await destinationRowOf(id)).toBeNull();
    expect(await db.select().from(backupCopies).where(eq(backupCopies.runId, backup.id))).toEqual(
      [],
    );
    expect(await runRowOf(backup.id)).not.toBeNull();
    const [event] = await eventsOf(db, company.companyId, 'backup.destination_removed');
    expect(event!.payload).toEqual({
      destinationId: id,
      kind: 'sftp',
      before: {
        name: 'NAS do escritório',
        isEnabled: true,
        s3Endpoint: null,
        s3Region: null,
        s3Bucket: null,
        s3Prefix: null,
        s3AccessKeyId: null,
        sftpHost: 'nas.example.test',
        sftpPort: 22,
        sftpUsername: 'backup',
        sftpFolder: null,
        sftpAuthentication: 'password',
        sftpHostKeySha256: FINGERPRINT_A,
      },
    });
    expect(JSON.stringify(event!.payload)).not.toContain(encrypted);
  });

  test('a destination of another company is not_found', async () => {
    const company = await newBackupCompany(db);
    const other = await newBackupCompany(db);
    const { id } = await createDestination(other, s3Settings);

    const removal = runAs(db, company.admin, removeBackupDestination, { id });

    expect(await refusalOf(removal)).toEqual({ code: 'not_found', status: 404 });
    expect(await destinationRowOf(id)).not.toBeNull();
  });
});

describe('Fazer backup agora', () => {
  test('queues a backup by hand with what the settings include', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, { ...dailySchedule, includesFiles: false });

    const run = await runAs(db, company.admin, requestBackupRun, {});

    expect(run).toMatchObject({ trigger: 'manual', status: 'queued', copies: [] });
    expect(await runRowOf(run.id)).toMatchObject({
      companyId: company.companyId,
      requestedById: company.admin.userId,
      includesDatabase: true,
      includesFiles: false,
      publicKey: null,
    });
    const [event] = await eventsOf(db, company.companyId, 'backup.requested');
    expect(event).toMatchObject({ entityType: 'backup', entityId: run.id });
    expect(event!.payload).toEqual({ includesDatabase: true, includesFiles: false });
  });

  test('works while the schedule is switched off, as long as a key is saved', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, { ...dailySchedule, isEnabled: false });

    const run = await runAs(db, company.admin, requestBackupRun, {});

    expect(run.status).toBe('queued');
  });

  test('a second press while a backup waits gives back the same backup', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    const first = await runAs(db, company.admin, requestBackupRun, {});

    const second = await runAs(db, company.admin, requestBackupRun, {});

    expect(second.id).toBe(first.id);
    expect(await eventsOf(db, company.companyId, 'backup.requested')).toHaveLength(1);
  });

  test('with no key saved there is nothing to encrypt with: public_key_required', async () => {
    const company = await newBackupCompany(db);

    const request = runAs(db, company.admin, requestBackupRun, {});

    expect(await refusalOf(request)).toEqual({ code: 'public_key_required', status: 422 });
  });
});

describe('Excluir and Baixar', () => {
  test('Excluir marks the backup deleted by hand, by whom, and records its file name', async () => {
    const company = await newBackupCompany(db);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);

    await runAs(db, company.admin, deleteBackup, { id: backup.id });

    expect(await runRowOf(backup.id)).toMatchObject({
      deletedAt: NOW,
      deletedById: company.admin.userId,
      deleteReason: 'by_hand',
    });
    const [event] = await eventsOf(db, company.companyId, 'backup.deleted');
    expect(event).toMatchObject({ entityType: 'backup', entityId: backup.id });
    expect(event!.payload).toEqual({ fileName: backup.fileName, reason: 'by_hand' });
  });

  test('Excluir gives up the copies still waiting, and leaves those done as they are', async () => {
    const company = await newBackupCompany(db);
    const { id: s3Id } = await createDestination(company, s3Settings);
    const { id: sftpId } = await createDestination(company, sftpSettings);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);
    await db.insert(backupCopies).values([
      { runId: backup.id, destinationId: s3Id, status: 'pending', attemptCount: 1 },
      {
        runId: backup.id,
        destinationId: sftpId,
        status: 'succeeded',
        attemptCount: 1,
        finishedAt: NOW,
      },
    ]);

    await runAs(db, company.admin, deleteBackup, { id: backup.id });

    const copies = await db.select().from(backupCopies).where(eq(backupCopies.runId, backup.id));
    const statusOf = new Map(copies.map((copy) => [copy.destinationId, copy]));
    expect(statusOf.get(s3Id)).toMatchObject({
      status: 'failed',
      errorCode: 'backup_deleted',
      finishedAt: NOW,
      attemptCount: 1,
    });
    expect(statusOf.get(sftpId)).toMatchObject({ status: 'succeeded', errorCode: null });
    const failures = await eventsOf(db, company.companyId, 'backup.copy_failed');
    expect(failures.map((event) => event.payload)).toEqual([
      {
        destinationId: s3Id,
        attemptCount: 1,
        errorCode: 'backup_deleted',
        errorMessage: expect.any(String),
        nextAttemptAt: null,
      },
    ]);
  });

  test('a backup deleted already is not_found, to Excluir and to Baixar', async () => {
    const company = await newBackupCompany(db);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);
    await runAs(db, company.admin, deleteBackup, { id: backup.id });

    const deleteAgain = await refusalOf(runAs(db, company.admin, deleteBackup, { id: backup.id }));
    const download = await refusalOf(
      runAs(db, company.admin, recordBackupDownload, { id: backup.id }),
    );

    expect(deleteAgain).toEqual({ code: 'not_found', status: 404 });
    expect(download).toEqual({ code: 'not_found', status: 404 });
  });

  test('Baixar records who downloaded which backup', async () => {
    const company = await newBackupCompany(db);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);

    const downloaded = await runAs(db, company.admin, recordBackupDownload, { id: backup.id });

    expect(downloaded.fileName).toBe(backup.fileName);
    const [event] = await eventsOf(db, company.companyId, 'backup.downloaded');
    expect(event).toMatchObject({
      entityType: 'backup',
      entityId: backup.id,
      actorId: company.admin.id,
    });
    expect(event!.payload).toEqual({ fileName: backup.fileName });
  });
});

describe('only an Administrador', () => {
  test('a Gestor gets not_found from every backup command, and nothing changes', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    const { id: destinationId } = await createDestination(company, s3Settings);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);

    const attempts = [
      () =>
        runAs(db, company.manager, saveBackupSettings, { ...dailySchedule, keepBackupCount: 3 }),
      () =>
        runAs(db, company.manager, saveBackupDestination, {
          mode: 'update',
          id: destinationId,
          settings: { ...s3Settings, name: 'Do Gestor' },
          secret: { kind: 'keep' },
        }),
      () =>
        runAs(db, company.manager, saveBackupDestination, {
          mode: 'create',
          id: newId(),
          settings: sftpSettings,
          secret: { kind: 'keep' },
        }),
      () => runAs(db, company.manager, removeBackupDestination, { id: destinationId }),
      () => runAs(db, company.manager, requestBackupRun, {}),
      () => runAs(db, company.manager, deleteBackup, { id: backup.id }),
      () => runAs(db, company.manager, recordBackupDownload, { id: backup.id }),
    ];

    const refusals = [];
    for (const attempt of attempts) refusals.push(await refusalOf(attempt()));

    expect(refusals).toEqual(attempts.map(() => ({ code: 'not_found', status: 404 })));
    expect((await settingsRowOf(company.companyId))!.keepBackupCount).toBe(14);
    expect((await destinationRowOf(destinationId))!.name).toBe('Arquivo na nuvem');
    expect((await runRowOf(backup.id))!.deletedAt).toBeNull();
    expect(await eventsOf(db, company.companyId, 'backup.downloaded')).toEqual([]);
  });
});

describe('what the Backup tab reads', () => {
  test('before anything is saved, the defaults, no destinations and no backups', async () => {
    const company = await newBackupCompany(db);

    const overview = await readBackupOverview(db, company.companyId, SERVER_ID);

    expect(overview).toEqual({
      isRestoredCopy: false,
      settings: { ...defaultBackupSettings, isSaved: false, updatedAt: null },
      destinations: [],
      runs: [],
      lastRun: null,
      progress: null,
      serverSpace: null,
      canRestore: false,
    });
  });

  test('the settings at HH:MM, destinations without their secret, kept backups newest first', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    const { id: destinationId, encrypted } = await createDestination(company, s3Settings);
    const older = await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -48), KEY_B);
    const newer = await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -24));
    const deleted = await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -72));
    await runAs(db, company.admin, deleteBackup, { id: deleted.id });
    await db.insert(backupCopies).values({
      runId: newer.id,
      destinationId,
      status: 'failed',
      attemptCount: 3,
      finishedAt: NOW,
      errorCode: 'timeout',
      errorMessage: 'The destination did not answer in time',
    });
    const queued = await runAs(db, company.admin, requestBackupRun, {});

    const overview = await readBackupOverview(db, company.companyId, SERVER_ID);

    expect(overview.settings).toMatchObject({ isSaved: true, scheduleTimeOfDay: '02:30' });
    expect(overview.destinations).toEqual([
      expect.objectContaining({ id: destinationId, kind: 's3', hasSecret: true }),
    ]);
    expect(JSON.stringify(overview)).not.toContain(encrypted);
    expect(overview.runs.map((run) => run.id)).toEqual([newer.id, older.id]);
    expect(overview.runs.map((run) => run.publicKey)).toEqual([KEY_A, KEY_B]);
    expect(overview.runs[0]!.copies).toEqual([
      { destinationId, status: 'failed', errorCode: 'timeout' },
    ]);
    expect(overview.lastRun).toMatchObject({ id: queued.id, status: 'queued' });
    expect(overview.serverSpace).toBeNull();
  });
});

describe('the top bar\'s "!"', () => {
  test('backups not set up: no settings, no key, or switched off', async () => {
    const unsaved = await newBackupCompany(db);
    const withoutKey = await newBackupCompany(db);
    await runAs(db, withoutKey.admin, saveBackupSettings, {
      ...dailySchedule,
      isEnabled: false,
      publicKey: undefined,
    });
    const switchedOff = await newBackupCompany(db);
    await runAs(db, switchedOff.admin, saveBackupSettings, { ...dailySchedule, isEnabled: false });

    expect(await backupProblemOf(db, unsaved.admin, NOW, SERVER_ID)).toBe('not_configured');
    expect(await backupProblemOf(db, withoutKey.admin, NOW, SERVER_ID)).toBe('not_configured');
    expect(await backupProblemOf(db, switchedOff.admin, NOW, SERVER_ID)).toBe('not_configured');
  });

  test('a daily schedule is overdue 49 hours after the last good backup, not 47', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule, hoursAfter(NOW, -100));
    await insertFinishedBackup(db, company.companyId, NOW);

    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 47), SERVER_ID)).toBeNull();
    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 49), SERVER_ID)).toBe(
      'overdue',
    );
  });

  test('a Monday-only schedule allows a week and a day', async () => {
    const company = await newBackupCompany(db);
    await runAs(
      db,
      company.admin,
      saveBackupSettings,
      { ...dailySchedule, scheduleWeekDays: ['monday'] },
      hoursAfter(NOW, -100),
    );
    await insertFinishedBackup(db, company.companyId, NOW);

    expect(
      await backupProblemOf(db, company.admin, hoursAfter(NOW, 7 * 24 + 23), SERVER_ID),
    ).toBeNull();
    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 8 * 24 + 1), SERVER_ID)).toBe(
      'overdue',
    );
  });

  test('set up but never backed up counts from the last save', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);

    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 47), SERVER_ID)).toBeNull();
    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 49), SERVER_ID)).toBe(
      'overdue',
    );
  });

  test('failed when a copy of the last good backup failed', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    const { id: destinationId } = await createDestination(company, s3Settings);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);
    await db.insert(backupCopies).values({
      runId: backup.id,
      destinationId,
      status: 'failed',
      attemptCount: 3,
      finishedAt: NOW,
      errorCode: 'authentication_failed',
      errorMessage: 'The destination refused the login',
    });

    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 1), SERVER_ID)).toBe('failed');
  });

  test('a copy given up because the backup was deleted or the destination switched off is no failure', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    const { id: deletedFor } = await createDestination(company, s3Settings);
    const { id: switchedOff } = await createDestination(company, sftpSettings);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);
    // Ruling R18: these end failed with no alert; nobody failed.
    await db.insert(backupCopies).values([
      {
        runId: backup.id,
        destinationId: deletedFor,
        status: 'failed',
        attemptCount: 0,
        finishedAt: NOW,
        errorCode: 'backup_deleted',
        errorMessage: 'The backup was deleted before it was copied',
      },
      {
        runId: backup.id,
        destinationId: switchedOff,
        status: 'failed',
        attemptCount: 0,
        finishedAt: NOW,
        errorCode: 'destination_disabled',
        errorMessage: 'The destination was switched off',
      },
    ]);

    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 1), SERVER_ID)).toBeNull();
  });

  test('failed when the last backup failed, even with a good one before it', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -2));
    await db.insert(backupRuns).values({
      companyId: company.companyId,
      trigger: 'schedule',
      status: 'failed',
      startedAt: hoursAfter(NOW, -1),
      finishedAt: NOW,
      includesDatabase: true,
      includesFiles: true,
      publicKey: KEY_A,
      errorCode: 'dump_failed',
      errorMessage: 'pg_dump stopped',
    });

    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 1), SERVER_ID)).toBe('failed');
  });

  test('nothing to say when the last backup and its copies went well', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);
    const { id: destinationId } = await createDestination(company, s3Settings);
    const backup = await insertFinishedBackup(db, company.companyId, NOW);
    await db.insert(backupCopies).values({
      runId: backup.id,
      destinationId,
      status: 'succeeded',
      attemptCount: 1,
      finishedAt: NOW,
    });

    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 1), SERVER_ID)).toBeNull();
  });

  test('only an Administrador is told: a Gestor gets nothing', async () => {
    const company = await newBackupCompany(db);

    expect(await backupProblemOf(db, company.admin, NOW, SERVER_ID)).toBe('not_configured');
    expect(await backupProblemOf(db, company.manager, NOW, SERVER_ID)).toBeNull();
  });
});

describe('a database restored or copied from another server (ruling R21)', () => {
  /** Settings saved and switched on here, then recorded as another server's, as a restore has. */
  async function restoredCompany(): Promise<BackupCompany> {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      installationId: OTHER_SERVER_ID,
    });
    return company;
  }

  /** A backup the other server was making when the database was copied. */
  async function insertRunningBackup(companyId: string) {
    const [run] = await db
      .insert(backupRuns)
      .values({
        companyId,
        trigger: 'schedule',
        status: 'running',
        startedAt: hoursAfter(NOW, -1),
        leaseUntil: hoursAfter(NOW, 1),
        includesDatabase: true,
        includesFiles: true,
        publicKey: KEY_A,
        createdAt: hoursAfter(NOW, -1),
        updatedAt: hoursAfter(NOW, -1),
      })
      .returning();
    return run!;
  }

  /** A backup's file as the route finds it in this server's folder. */
  const fileOf = (run: { fileName: string | null; sizeBytes: number | null }) => ({
    name: run.fileName!,
    sizeBytes: run.sizeBytes!,
  });

  test('the first save that switches backups on records this server; later saves keep it', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      isEnabled: false,
      installationId: SERVER_ID,
    });
    expect((await settingsRowOf(company.companyId))!.installationId).toBeNull();

    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      installationId: SERVER_ID,
    });
    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      keepBackupCount: 7,
      installationId: OTHER_SERVER_ID,
    });

    expect((await settingsRowOf(company.companyId))!.installationId).toBe(SERVER_ID);
  });

  test('settings of another server are a restored copy, said before failures or lateness', async () => {
    const company = await restoredCompany();
    await db.insert(backupRuns).values({
      companyId: company.companyId,
      trigger: 'schedule',
      status: 'failed',
      startedAt: hoursAfter(NOW, -1),
      finishedAt: NOW,
      includesDatabase: true,
      includesFiles: true,
      publicKey: KEY_A,
      errorCode: 'dump_failed',
      errorMessage: 'pg_dump stopped',
    });

    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 100), SERVER_ID)).toBe(
      'restored_copy',
    );
    expect((await readBackupOverview(db, company.companyId, SERVER_ID)).isRestoredCopy).toBe(true);
    // The other server itself is no restored copy.
    expect(await backupProblemOf(db, company.admin, NOW, OTHER_SERVER_ID)).toBe('failed');
    // A backups folder with no id yet (new, or recreated) cannot be the one recorded: paused too.
    expect(await backupProblemOf(db, company.admin, NOW, null)).toBe('restored_copy');
    expect((await readBackupOverview(db, company.companyId, null)).isRestoredCopy).toBe(true);
  });

  test('settings that record no server yet are nobody’s copy, whatever this server’s id', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, dailySchedule);

    expect(await backupProblemOf(db, company.admin, NOW, null)).not.toBe('restored_copy');
    expect((await readBackupOverview(db, company.companyId, SERVER_ID)).isRestoredCopy).toBe(false);
  });

  test('Fazer backup agora waits for backups to be turned on here: backups_paused', async () => {
    const company = await restoredCompany();

    const press = runAs(db, company.admin, requestBackupRun, { installationId: SERVER_ID });

    expect(await refusalOf(press)).toEqual({ code: 'backups_paused', status: 409 });
    // Nor while this server's folder has no id: the worker would never make it.
    const unknown = runAs(db, company.admin, requestBackupRun, { installationId: null });
    expect(await refusalOf(unknown)).toEqual({ code: 'backups_paused', status: 409 });
    expect(await eventsOf(db, company.companyId, 'backup.requested')).toEqual([]);
  });

  test('Ativar backups neste servidor keeps the backups whose file is here and ends the rest', async () => {
    const company = await restoredCompany();
    const { id: destinationId } = await createDestination(company, s3Settings);
    const here = await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -30));
    const elsewhere = await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -6));
    await db.insert(backupCopies).values({
      runId: elsewhere.id,
      destinationId,
      status: 'pending',
      attemptCount: 1,
      nextAttemptAt: NOW,
      errorCode: 'timeout',
      errorMessage: 'Too slow',
    });
    const running = await insertRunningBackup(company.companyId);
    const adoptedAt = hoursAfter(NOW, 2);

    const result = await runAs(
      db,
      company.admin,
      adoptBackupInstallation,
      { installationId: SERVER_ID, presentFiles: [fileOf(here)] },
      adoptedAt,
    );

    expect(result).toEqual({ runsNotOnThisServer: 2, runsInterrupted: 1 });
    expect(await runRowOf(here.id)).toMatchObject({ deletedAt: null });
    expect(await runRowOf(elsewhere.id)).toMatchObject({
      deletedAt: adoptedAt,
      deletedById: company.admin.userId,
      deleteReason: 'not_on_this_server',
    });
    expect(await runRowOf(running.id)).toMatchObject({
      status: 'failed',
      errorCode: 'interrupted',
      deleteReason: 'not_on_this_server',
    });
    const [copy] = await db.select().from(backupCopies).where(eq(backupCopies.runId, elsewhere.id));
    expect(copy).toMatchObject({ status: 'failed', errorCode: 'backup_deleted' });
    const settings = (await settingsRowOf(company.companyId))!;
    expect(settings).toMatchObject({ installationId: SERVER_ID, updatedAt: adoptedAt });

    const [adopted] = await eventsOf(db, company.companyId, 'backup.installation_adopted');
    expect(adopted).toMatchObject({ entityType: 'company', entityId: company.companyId });
    expect(adopted!.payload).toEqual({
      installationId: SERVER_ID,
      previousInstallationId: OTHER_SERVER_ID,
      runsNotOnThisServer: 2,
      runsInterrupted: 1,
    });
    const deleted = await eventsOf(db, company.companyId, 'backup.deleted');
    expect(deleted.map((event) => event.payload)).toEqual([
      { fileName: elsewhere.fileName, reason: 'not_on_this_server' },
    ]);
    const failed = await eventsOf(db, company.companyId, 'backup.failed');
    expect(failed.map((event) => event.entityId)).toEqual([running.id]);
  });

  test('a file here of that name is this server’s only with the backup’s size, and only made', async () => {
    const company = await restoredCompany();
    const same = await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -30));
    const otherSize = await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -6));
    const running = await insertRunningBackup(company.companyId);
    await db
      .update(backupRuns)
      .set({ fileName: 'axion-flow-backup-running.tar' })
      .where(eq(backupRuns.id, running.id));

    const result = await runAs(db, company.admin, adoptBackupInstallation, {
      installationId: SERVER_ID,
      presentFiles: [
        fileOf(same),
        { name: otherSize.fileName!, sizeBytes: otherSize.sizeBytes! + 1 },
        { name: 'axion-flow-backup-running.tar', sizeBytes: 4096 },
      ],
    });

    expect(result).toEqual({ runsNotOnThisServer: 2, runsInterrupted: 1 });
    expect((await runRowOf(same.id))!.deletedAt).toBeNull();
    expect(await runRowOf(otherSize.id)).toMatchObject({ deleteReason: 'not_on_this_server' });
    expect(await runRowOf(running.id)).toMatchObject({ deleteReason: 'not_on_this_server' });
  });

  test('on settings that record no server yet it only records this one', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, { ...dailySchedule, isEnabled: false });
    const backup = await insertFinishedBackup(db, company.companyId, NOW);
    const running = await insertRunningBackup(company.companyId);

    const result = await runAs(db, company.admin, adoptBackupInstallation, {
      installationId: SERVER_ID,
      presentFiles: [],
    });

    expect(result).toEqual({ runsNotOnThisServer: 0, runsInterrupted: 0 });
    expect((await settingsRowOf(company.companyId))!.installationId).toBe(SERVER_ID);
    expect((await runRowOf(backup.id))!.deletedAt).toBeNull();
    expect((await runRowOf(running.id))!.status).toBe('running');
    const [adopted] = await eventsOf(db, company.companyId, 'backup.installation_adopted');
    expect(adopted!.payload).toMatchObject({ previousInstallationId: null, runsInterrupted: 0 });
  });

  test('after it, the list, the space and the "!" know only this server’s backups', async () => {
    const company = await restoredCompany();
    const here = await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -30));
    await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -6));
    await insertRunningBackup(company.companyId);

    await runAs(db, company.admin, adoptBackupInstallation, {
      installationId: SERVER_ID,
      presentFiles: [fileOf(here)],
    });

    const overview = await readBackupOverview(db, company.companyId, SERVER_ID);
    expect(overview.isRestoredCopy).toBe(false);
    expect(overview.runs.map((run) => run.id)).toEqual([here.id]);
    expect(overview.lastRun?.id).toBe(here.id);
    // The interrupted backup was the other server's: no "failed", and the wait counts from now.
    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 1), SERVER_ID)).toBeNull();
  });

  test('with no file here at all, every backup goes and nothing is late before the next slot', async () => {
    const company = await restoredCompany();
    await insertFinishedBackup(db, company.companyId, hoursAfter(NOW, -500));

    await runAs(db, company.admin, adoptBackupInstallation, {
      installationId: SERVER_ID,
      presentFiles: [],
    });

    const overview = await readBackupOverview(db, company.companyId, SERVER_ID);
    expect(overview.runs).toEqual([]);
    expect(overview.lastRun).toBeNull();
    expect(await backupProblemOf(db, company.admin, hoursAfter(NOW, 47), SERVER_ID)).toBeNull();
  });

  test('on settings that are this server’s already it changes nothing', async () => {
    const company = await newBackupCompany(db);
    await runAs(db, company.admin, saveBackupSettings, {
      ...dailySchedule,
      installationId: SERVER_ID,
    });
    const backup = await insertFinishedBackup(db, company.companyId, NOW);

    const result = await runAs(db, company.admin, adoptBackupInstallation, {
      installationId: SERVER_ID,
      presentFiles: [],
    });

    expect(result).toEqual({ runsNotOnThisServer: 0, runsInterrupted: 0 });
    expect((await runRowOf(backup.id))!.deletedAt).toBeNull();
    expect(await eventsOf(db, company.companyId, 'backup.installation_adopted')).toEqual([]);
  });

  test('only an Administrador: a Gestor gets not_found and nothing changes', async () => {
    const company = await restoredCompany();

    const attempt = runAs(db, company.manager, adoptBackupInstallation, {
      installationId: SERVER_ID,
      presentFiles: [],
    });

    expect(await refusalOf(attempt)).toEqual({ code: 'not_found', status: 404 });
    expect((await settingsRowOf(company.companyId))!.installationId).toBe(OTHER_SERVER_ID);
  });
});
