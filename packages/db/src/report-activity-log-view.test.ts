// `report_activity_log` (0018_activity_log.sql, 0020_permission_reach.sql for the reasons a day
// is justified with, and 0023_backups.sql for backups; docs/database.md): Configurações › Log de
// atividades for spreadsheets, one row per thing done to the company, read the way a spreadsheet
// reads it, as plain values. Its Ação must be the screen's (apps/web/src/i18n/pt-BR.json).
import { readFileSync } from 'node:fs';
import {
  ACTIVITY_LOG_EVENT_TYPES,
  activityLogActionOf,
  newId,
  type ActivityLogEventType,
} from '@rr/shared';
import type { Client as Connection, QueryResultRow } from 'pg';
import type { Db } from './client.js';
import { reportTestClient } from './report-test-client.js';
import { boards, companies, events, users } from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

const screenActions = (
  JSON.parse(
    readFileSync(new URL('../../../apps/web/src/i18n/pt-BR.json', import.meta.url), 'utf8'),
  ) as { activityLog: { actions: Record<string, string> } }
).activityLog.actions;

let db: Db;
let drop: () => Promise<void>;
let reader: Connection;
const ids = { company: newId(), ana: newId(), board: newId(), goneBoard: newId() };

beforeAll(async () => {
  const testDb = await createTestDb();
  ({ db, drop } = testDb);
  reader = await reportTestClient(testDb.url);
  await db
    .insert(companies)
    .values({ id: ids.company, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  await db.insert(users).values({
    id: ids.ana,
    companyId: ids.company,
    username: 'ana',
    email: null,
    name: 'Ana Souza',
    role: 'admin',
    profileId: await builtInProfileIdFor(db, ids.company, 'admin'),
  });
  await db.insert(boards).values({ id: ids.board, companyId: ids.company, name: 'Especificação' });
});

afterAll(async () => {
  await reader.end();
  await drop();
});

/** Writes one event of the company, done by Ana unless said, and returns its id. */
async function record(
  type: string,
  payload: unknown,
  options: { entityId?: string; entityType?: string; actorType?: string; at?: string } = {},
): Promise<string> {
  const id = newId();
  const isPerson = (options.actorType ?? 'user') === 'user';
  await db.insert(events).values({
    id,
    companyId: ids.company,
    type,
    entityType: options.entityType ?? type.split('.')[0]!,
    entityId: options.entityId ?? newId(),
    actorType: options.actorType ?? 'user',
    actorId: isPerson ? ids.ana : (options.actorType ?? 'system'),
    payload,
    occurredAt: new Date(options.at ?? '2026-12-10T15:00:00.000Z'),
  });
  return id;
}

async function rowOf(eventId: string): Promise<QueryResultRow | undefined> {
  const { rows } = await reader.query('SELECT * FROM report_activity_log WHERE event_id = $1', [
    eventId,
  ]);
  return rows[0];
}

/** A payload with the fields the log filters some types on (ACTIVITY_LOG_CHANGED_FIELDS). */
function payloadFor(type: ActivityLogEventType): unknown {
  if (type === 'user.updated') return { before: { isActive: true }, after: { isActive: false } };
  if (type === 'board.stage_updated') {
    return { stageId: newId(), before: { name: 'A' }, after: { name: 'B' } };
  }
  if (type === 'justification_reason.updated') {
    return { before: { isArchived: false }, after: { isArchived: true } };
  }
  return { after: { name: 'Algo' } };
}

test.each(ACTIVITY_LOG_EVENT_TYPES)(
  '%s is a row, under the Ação the screen shows',
  async (type) => {
    const eventId = await record(type, payloadFor(type));

    const row = await rowOf(eventId);

    expect(row?.action).toBe(screenActions[activityLogActionOf(type)!]);
  },
);

test('task work and personal settings are not in it', async () => {
  const moved = await record('task.moved', { fromStageId: newId(), toStageId: newId() });
  const ownLanguage = await record('user.updated', {
    before: { locale: 'pt-BR' },
    after: { locale: 'en' },
  });

  expect(await rowOf(moved)).toBeUndefined();
  expect(await rowOf(ownLanguage)).toBeUndefined();
});

test('a row says who, when in the company time zone, and what it was about by name', async () => {
  const eventId = await record(
    'board.stage_created',
    {
      stageId: newId(),
      after: { name: 'Aguardando Estimativa', position: 'a0', timeBehaviour: 'not_counting' },
    },
    { entityId: ids.board, entityType: 'board', at: '2026-12-10T02:30:00.000Z' },
  );

  expect(await rowOf(eventId)).toMatchObject({
    happened_at: '2026-12-09 23:30:00.000',
    done_by: 'Ana Souza',
    action: 'Criação de etapa',
    subject: 'Especificação',
    detail_name: 'Aguardando Estimativa',
    event_type: 'board.stage_created',
    company_name: 'Agência Fluxo',
  });
});

test('a backup event names the destination, or the backup by its file', async () => {
  const fileName = 'axion-flow-backup-2026-12-13-0230.tar';
  const removed = await record(
    'backup.destination_removed',
    { destinationId: newId(), kind: 'sftp', before: { name: 'NAS do escritório' } },
    { entityId: ids.company },
  );
  const downloaded = await record('backup.downloaded', { fileName });

  expect(await rowOf(removed)).toMatchObject({
    action: 'Configurações da empresa',
    subject: 'NAS do escritório',
  });
  expect(await rowOf(downloaded)).toMatchObject({
    action: 'Configurações da empresa',
    subject: fileName,
  });
});

test("Manter's nightly removal of old backups is not a row; an administrator's Excluir is", async () => {
  const fileName = 'axion-flow-backup-2026-12-01-0230.tar';
  // Ruling R8: the worker's routine is the same every night, and the tab shows it.
  const byRetention = await record(
    'backup.deleted',
    { fileName, reason: 'retention' },
    { actorType: 'system' },
  );
  const byHand = await record('backup.deleted', { fileName, reason: 'by_hand' });

  expect(await rowOf(byRetention)).toBeUndefined();
  expect(await rowOf(byHand)).toMatchObject({
    action: 'Configurações da empresa',
    subject: fileName,
  });
});

test('turning backups on for a restored database is about the company', async () => {
  const adopted = await record(
    'backup.installation_adopted',
    {
      installationId: newId(),
      previousInstallationId: newId(),
      runsNotOnThisServer: 3,
      runsInterrupted: 1,
    },
    { entityId: ids.company, entityType: 'company' },
  );

  expect(await rowOf(adopted)).toMatchObject({
    action: 'Configurações da empresa',
    subject: 'Agência Fluxo',
    event_type: 'backup.installation_adopted',
  });
});

test('what is gone keeps the name its event holds; a deleted task reads "#número - título"', async () => {
  const boardGone = await record(
    'board.deleted',
    { before: { name: 'Protótipos', isLocked: false }, snapshot: { stages: [], members: [] } },
    { entityId: ids.goneBoard, entityType: 'board' },
  );
  const taskGone = await record(
    'task.deleted',
    { number: 64246, snapshot: { title: 'Ajustar o relatório' } },
    { entityType: 'task', actorType: 'system' },
  );

  expect(await rowOf(boardGone)).toMatchObject({ subject: 'Protótipos', action: 'Apagar quadro' });
  expect(await rowOf(taskGone)).toMatchObject({
    subject: '#64246 - Ajustar o relatório',
    done_by: 'Sistema',
    action: 'Apagar tarefa',
  });
});
