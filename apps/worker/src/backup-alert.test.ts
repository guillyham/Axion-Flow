// The e-mail an administrator gets when a backup, or a copy of one, failed (backups design,
// "Alerts"): to every active administrator with an e-mail address, in pt-BR, with the reason in
// plain words and where to look, never a raw error. Sending is faked here; sendEmail has its own
// tests in apps/api.
import { backupDestinations, backupRuns, companies, users, type Db } from '@rr/db';
import { builtInProfileIdFor, createTestDb } from '@rr/db/testing';
import { newId, type BuiltInRole } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { sendEmail, type EmailMessage } from '@rr/api/src/mail/send-email.js';
import { newBackupCompany, s3Settings, KEY_A } from '@rr/api/src/test/backup-fixtures.js';
import { testConfig } from '@rr/api/src/test/helpers.js';
import { backupErrorMeaning, sendBackupAlert } from './backup-alert.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop();
});

type Sent = { companyId: string; message: EmailMessage };

const quietLogger = { info() {}, warn() {}, error() {} };

/** A logger that keeps its warnings, for the tests that read them. */
function recordingLogger() {
  const warnings: { message: string; fields: Record<string, unknown> | undefined }[] = [];
  return {
    warnings,
    info() {},
    error() {},
    warn(message: string, fields?: Record<string, unknown>) {
      warnings.push({ message, fields });
    },
  };
}

/** A sendEmail that records what it was given and says it sent it. */
function recordingSend(sent: Sent[]): typeof sendEmail {
  return async (_deps, companyId, message) => {
    sent.push({ companyId, message });
    return { sent: true };
  };
}

async function person(
  companyId: string,
  role: BuiltInRole,
  fields: Partial<typeof users.$inferInsert> = {},
) {
  const id = newId();
  await db.insert(users).values({
    id,
    companyId,
    username: `pessoa-${id.toLowerCase()}`,
    name: `Pessoa ${role}`,
    role,
    profileId: await builtInProfileIdFor(db, companyId, role),
    ...fields,
  });
  return id;
}

async function failedRun(companyId: string) {
  const [run] = await db
    .insert(backupRuns)
    .values({
      companyId,
      trigger: 'schedule',
      status: 'failed',
      startedAt: new Date('2026-12-13T05:30:00.000Z'),
      finishedAt: new Date('2026-12-13T05:31:00.000Z'),
      includesDatabase: true,
      includesFiles: true,
      publicKey: KEY_A,
      errorCode: 'dump_failed',
      errorMessage: 'pg_dump exited with code 1: FATAL password authentication failed',
    })
    .returning();
  return run!;
}

test('a failed backup e-mails every active administrator with an address, and nobody else', async () => {
  const { companyId } = await newBackupCompany(db);
  await db
    .update(companies)
    .set({ timezone: 'America/Sao_Paulo' })
    .where(eq(companies.id, companyId));
  await person(companyId, 'admin', { email: 'ana@empresa.test' });
  await person(companyId, 'admin', { email: 'bruno@empresa.test' });
  await person(companyId, 'admin', { email: 'antiga@empresa.test', isActive: false });
  await person(companyId, 'admin', { email: 'bot@empresa.test', isBot: true });
  await person(companyId, 'admin', { email: 'setup@empresa.test', isSetupAccount: true });
  await person(companyId, 'admin');
  await person(companyId, 'manager', { email: 'gestor@empresa.test' });
  const sent: Sent[] = [];

  await sendBackupAlert(
    { db, config: testConfig, logger: quietLogger, send: recordingSend(sent) },
    companyId,
    {
      kind: 'run_failed',
      run: await failedRun(companyId),
    },
  );

  expect(sent.map((one) => one.message.to).sort()).toEqual([
    'ana@empresa.test',
    'bruno@empresa.test',
  ]);
  const { message } = sent[0]!;
  expect(message.subject).toBe('Axion Flow: o backup falhou');
  expect(message.text).toContain('13/12/2026 02:30');
  expect(message.text).toContain(backupErrorMeaning('dump_failed'));
  expect(message.text).toContain('Configurações › Backup');
  // The stored message is for the logs: it never goes out by e-mail.
  expect(message.text).not.toContain('pg_dump exited');
  expect(message.text).not.toContain('password');
});

test('a copy given up names its destination and says the backup stayed on the server', async () => {
  const { companyId } = await newBackupCompany(db);
  await person(companyId, 'admin', { email: 'ana@empresa.test' });
  const run = await failedRun(companyId);
  const [destination] = await db
    .insert(backupDestinations)
    .values({ ...s3Settings, id: newId(), companyId })
    .returning();
  const sent: Sent[] = [];

  await sendBackupAlert(
    { db, config: testConfig, logger: quietLogger, send: recordingSend(sent) },
    companyId,
    {
      kind: 'copy_failed',
      run: { ...run, status: 'succeeded', fileName: 'axion-flow-backup-2026-12-13-0530.tar' },
      destination: destination!,
      copy: {
        runId: run.id,
        destinationId: destination!.id,
        status: 'failed',
        attemptCount: 3,
        nextAttemptAt: null,
        finishedAt: new Date('2026-12-13T06:00:00.000Z'),
        errorCode: 'authentication_failed',
        errorMessage: 'The S3 access key was refused (InvalidAccessKeyId)',
      },
    },
  );

  const [{ message }] = sent as [Sent];
  expect(message.subject).toBe('Axion Flow: a cópia do backup para Arquivo na nuvem falhou');
  expect(message.text).toContain('Arquivo na nuvem');
  expect(message.text).toContain(backupErrorMeaning('authentication_failed'));
  expect(message.text).toContain('continua guardado neste servidor');
  expect(message.text).not.toContain('InvalidAccessKeyId');
});

test('an e-mail that cannot go, or a send that throws, never throws back', async () => {
  const { companyId } = await newBackupCompany(db);
  await person(companyId, 'admin', { email: 'ana@empresa.test' });
  await person(companyId, 'admin', { email: 'bruno@empresa.test' });
  const run = await failedRun(companyId);
  const tried: string[] = [];
  const throwing: typeof sendEmail = async (_deps, _companyId, message) => {
    tried.push(message.to);
    throw new Error('the mail server is gone');
  };
  const notConfigured: typeof sendEmail = async () => ({
    sent: false,
    problem: 'not_configured',
    detail: null,
  });

  await sendBackupAlert(
    { db, config: testConfig, logger: quietLogger, send: throwing },
    companyId,
    {
      kind: 'run_failed',
      run,
    },
  );
  await sendBackupAlert(
    { db, config: testConfig, logger: quietLogger, send: notConfigured },
    companyId,
    {
      kind: 'run_failed',
      run,
    },
  );

  // One failing address does not stop the others.
  expect(tried).toHaveLength(2);
});

test('an alert that cannot go because e-mail is not set up says so in the log', async () => {
  // Regression (Task 11, B5): a copy given up with no SMTP left no trace of the alert.
  const { companyId } = await newBackupCompany(db);
  await person(companyId, 'admin', { email: 'ana@empresa.test' });
  const logger = recordingLogger();
  const notConfigured: typeof sendEmail = async () => ({
    sent: false,
    problem: 'not_configured',
    detail: null,
  });

  await sendBackupAlert({ db, config: testConfig, logger, send: notConfigured }, companyId, {
    kind: 'run_failed',
    run: await failedRun(companyId),
  });

  expect(logger.warnings).toEqual([
    {
      message: 'backup alert not sent: e-mail is not set up',
      fields: { companyId, kind: 'run_failed', problem: 'not_configured' },
    },
  ]);
  // Never an address in the log.
  expect(JSON.stringify(logger.warnings)).not.toContain('ana@empresa.test');
});

test('an alert with no administrator to send it to says so in the log', async () => {
  const { companyId } = await newBackupCompany(db);
  const logger = recordingLogger();
  const sent: Sent[] = [];

  await sendBackupAlert({ db, config: testConfig, logger, send: recordingSend(sent) }, companyId, {
    kind: 'run_failed',
    run: await failedRun(companyId),
  });

  expect(sent).toEqual([]);
  expect(logger.warnings).toEqual([
    {
      message: 'backup alert not sent: no active administrator has an e-mail address',
      fields: { companyId, kind: 'run_failed' },
    },
  ]);
});

test('an alert that went out leaves no warning', async () => {
  const { companyId } = await newBackupCompany(db);
  await person(companyId, 'admin', { email: 'ana@empresa.test' });
  const logger = recordingLogger();

  await sendBackupAlert({ db, config: testConfig, logger, send: recordingSend([]) }, companyId, {
    kind: 'run_failed',
    run: await failedRun(companyId),
  });

  expect(logger.warnings).toEqual([]);
});

test('every error code reads as a sentence of its own', () => {
  expect(backupErrorMeaning('multiple_companies')).toMatch(/mais de uma empresa/);
  expect(backupErrorMeaning('not_enough_space')).toMatch(/espaço/);
});
