// The backup tables (0023_backups.sql; backups design, "Tables"): what a fresh database gets, the
// rules the database itself keeps (a destination has its kind's settings, one running backup per
// company), who may manage backups, and that the spreadsheet reader never reaches the
// destinations' secrets.
import { randomBytes } from 'node:crypto';
import { newId, type Actor, type BackupWeekDay, type BuiltInRole } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { Client } from 'pg';
import type { Db } from './client.js';
import { setUpReportReader } from './report-reader.js';
import {
  backupDestinations,
  backupRuns,
  companies,
  companyBackupSettings,
  users,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';
import { canManageBackups } from './visibility.js';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let db: Db;
const companyId = newId();

beforeAll(async () => {
  testDb = await createTestDb();
  db = testDb.db;
  await db.insert(companies).values({ id: companyId, name: 'Agência Fluxo', timezone: 'UTC' });
});

afterAll(async () => {
  await testDb.drop();
});

/** A person of the company with one of the built-in profiles, as the actor of a request. */
async function personWith(role: BuiltInRole): Promise<Actor> {
  const id = newId();
  await db.insert(users).values({
    id,
    companyId,
    username: `pessoa-${id.toLowerCase()}`,
    name: `Pessoa ${role}`,
    role,
    profileId: await builtInProfileIdFor(db, companyId, role),
  });
  return { kind: 'user', id, companyId, userId: id, role };
}

/** The PostgreSQL error a refused write ends with (Drizzle wraps it in `cause`). */
async function refusalOf(write: Promise<unknown>): Promise<unknown> {
  const error = await write.then(
    () => null,
    (failure: unknown) => failure,
  );
  return (error as { cause?: unknown } | null)?.cause ?? error;
}

test('a migrated database has the four backup tables', async () => {
  const { rows } = await db.$client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name LIKE '%backup%' ORDER BY table_name`,
  );

  expect(rows.map((row) => row.table_name)).toEqual([
    'backup_copies',
    'backup_destinations',
    'backup_runs',
    'company_backup_settings',
  ]);
});

test('the schedule keeps its days by name and its time of day, and refuses a day that is not one', async () => {
  const schedule = {
    isEnabled: false,
    scheduleWeekDays: ['monday', 'friday'] as BackupWeekDay[],
    scheduleTimeOfDay: '02:30',
    keepBackupCount: 14,
    includesDatabase: true,
    includesFiles: true,
  };
  await db.insert(companyBackupSettings).values({ ...schedule, companyId });

  const [saved] = await db
    .select()
    .from(companyBackupSettings)
    .where(eq(companyBackupSettings.companyId, companyId));
  const otherCompanyId = newId();
  await db.insert(companies).values({ id: otherCompanyId, name: 'Outra', timezone: 'UTC' });
  const notADay = db.insert(companyBackupSettings).values({
    ...schedule,
    companyId: otherCompanyId,
    scheduleWeekDays: ['someday'] as unknown as BackupWeekDay[],
  });

  expect(saved).toMatchObject({
    scheduleWeekDays: ['monday', 'friday'],
    scheduleTimeOfDay: '02:30:00',
  });
  expect(await refusalOf(notADay)).toMatchObject({
    code: '23514',
    constraint: 'company_backup_settings_week_days_check',
  });
});

test('a schedule needs at least one day', async () => {
  const otherCompanyId = newId();
  await db.insert(companies).values({ id: otherCompanyId, name: 'Sem dias', timezone: 'UTC' });

  const noDay = db.insert(companyBackupSettings).values({
    companyId: otherCompanyId,
    isEnabled: false,
    scheduleWeekDays: [],
    scheduleTimeOfDay: '02:30',
    keepBackupCount: 14,
    includesDatabase: true,
    includesFiles: true,
  });

  expect(await refusalOf(noDay)).toMatchObject({
    code: '23514',
    constraint: 'company_backup_settings_week_days_check',
  });
});

test('an S3 destination without a bucket is refused', async () => {
  const withoutBucket = db.insert(backupDestinations).values({
    companyId,
    kind: 's3',
    name: 'Arquivo na nuvem',
    isEnabled: true,
    s3Endpoint: 'https://s3.example.test',
    s3Region: 'us-east-1',
    s3AccessKeyId: 'AKIAEXAMPLE',
    secretEncrypted: 'v1.iv.tag.ciphertext',
  });

  expect(await refusalOf(withoutBucket)).toMatchObject({
    code: '23514',
    constraint: 'backup_destinations_kind_settings_check',
  });
});

test('an SFTP destination may not carry S3 settings', async () => {
  const mixed = db.insert(backupDestinations).values({
    companyId,
    kind: 'sftp',
    name: 'NAS do escritório',
    isEnabled: true,
    sftpHost: 'nas.example.test',
    sftpPort: 22,
    sftpUsername: 'backup',
    sftpAuthentication: 'password',
    s3Bucket: 'sobrou',
    secretEncrypted: 'v1.iv.tag.ciphertext',
  });

  expect(await refusalOf(mixed)).toMatchObject({
    code: '23514',
    constraint: 'backup_destinations_kind_settings_check',
  });
});

test('a company has at most one destination of each kind', async () => {
  const otherCompanyId = newId();
  await db.insert(companies).values({ id: otherCompanyId, name: 'Destinos', timezone: 'UTC' });
  const sftp = {
    companyId: otherCompanyId,
    kind: 'sftp',
    name: 'NAS do escritório',
    isEnabled: true,
    sftpHost: 'nas.example.test',
    sftpPort: 22,
    sftpUsername: 'backup',
    sftpAuthentication: 'password',
  } as const;
  await db.insert(backupDestinations).values(sftp);

  const second = db.insert(backupDestinations).values({ ...sftp, name: 'Outro NAS' });

  expect(await refusalOf(second)).toMatchObject({
    code: '23505',
    constraint: 'backup_destinations_one_per_kind_idx',
  });
});

test('a company has at most one backup running', async () => {
  const otherCompanyId = newId();
  await db.insert(companies).values({ id: otherCompanyId, name: 'Outra', timezone: 'UTC' });
  const running = {
    trigger: 'schedule',
    status: 'running',
    includesDatabase: true,
    includesFiles: true,
    publicKey: 'age1wwskyw522v3w2dz3g9fn02fxr6cmej4e8czhkxyv0y28u49wk4eqp2jech',
    startedAt: new Date(),
    leaseUntil: new Date(Date.now() + 60_000),
  } as const;
  await db.insert(backupRuns).values({ ...running, companyId });
  await db.insert(backupRuns).values({ ...running, companyId: otherCompanyId });

  const second = db.insert(backupRuns).values({ ...running, companyId });

  expect(await refusalOf(second)).toMatchObject({
    code: '23505',
    constraint: 'backup_runs_one_running_per_company_idx',
  });
});

test('only an Administrador manages backups', async () => {
  const administrator = await personWith('admin');
  const manager = await personWith('manager');
  const member = await personWith('member');

  expect(await canManageBackups(db, administrator)).toBe(true);
  expect(await canManageBackups(db, manager)).toBe(false);
  expect(await canManageBackups(db, member)).toBe(false);
});

test('the spreadsheet reader reads none of the backup tables, the secrets least of all', async () => {
  const reader = `rr_reader_${randomBytes(4).toString('hex')}`;
  await setUpReportReader({
    databaseUrl: testDb.url,
    password: `reader-${randomBytes(12).toString('hex')}`,
    user: reader,
  });
  try {
    const { rows } = await db.$client.query<{ table_name: string; can_read: boolean }>(
      `SELECT table_name, has_table_privilege($1, 'public.' || table_name, 'SELECT') AS can_read
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name LIKE '%backup%' ORDER BY table_name`,
      [reader],
    );

    expect(rows).toEqual([
      { table_name: 'backup_copies', can_read: false },
      { table_name: 'backup_destinations', can_read: false },
      { table_name: 'backup_runs', can_read: false },
      { table_name: 'company_backup_settings', can_read: false },
    ]);
  } finally {
    await db.$client.query(`DROP OWNED BY "${reader}"`);
    const root = new Client({ connectionString: process.env.RR_TEST_POSTGRES_URL! });
    await root.connect();
    try {
      await root.query(`DROP ROLE IF EXISTS "${reader}"`);
    } finally {
      await root.end();
    }
  }
});
