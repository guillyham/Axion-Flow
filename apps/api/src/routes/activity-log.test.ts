// Configurações › Log de atividades (owner request 2026-12-10): what administrators did to the
// company, read from `events`, 25 a page, newest first, with filters by person, Ação and period.
// Administrators only; everyone else gets 404.
import { events, permissionProfiles, type Db } from '@rr/db';
import { newId } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { deleteBoard } from '../commands/board-admin.js';
import { createBoard, createStage } from '../commands/boards.js';
import { executeCommand } from '../commands/bus.js';
import { deleteTask } from '../commands/task-delete.js';
import {
  createJustificationReason,
  orderJustificationReasons,
  updateJustificationReason,
} from '../commands/justification-reasons.js';
import { createTask } from '../commands/tasks.js';
import { convertProfilesOfEveryCompany } from '../maintenance/convert-profiles-to-reaches.js';
import { addTeamMember, createTeam } from '../commands/teams.js';
import { updateUser } from '../commands/user-edit.js';
import {
  as,
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

const ULID = /[0-9A-HJKMNP-TV-Z]{26}/;

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let adminCookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  adminCookie = await loginAs(app, admin);
});
afterAll(async () => t?.close());

async function logOf(query = '', cookie = adminCookie) {
  const reply = await app.inject({
    method: 'GET',
    url: `/api/v1/activity-log${query}`,
    headers: { cookie },
  });
  return { status: reply.statusCode, body: reply.json() };
}

/** A log entry's sentence, with its values, as the web app would write it. */
function sentencesOf(body: { items: { description: { key: string; values: object } }[] }) {
  return body.items.map((item) => ({ key: item.description.key, ...item.description.values }));
}

describe('GET /activity-log', () => {
  test('nobody but an administrator gets it: 404 for a member, 401 without a login', async () => {
    const memberCookie = await loginAs(app, member);

    expect((await logOf('', memberCookie)).status).toBe(404);
    const anonymous = await app.inject({ method: 'GET', url: '/api/v1/activity-log' });
    expect(anonymous.statusCode).toBe(401);
  });

  test('an invalid filter is a 400 for an administrator', async () => {
    expect((await logOf('?action=everything')).status).toBe(400);
  });

  test('lists what was done to the company, newest first, by name, and leaves out task work', async () => {
    const {
      result: { board },
    } = await executeCommand(db, as(admin), createBoard, { name: 'Especificação' });
    await executeCommand(db, as(admin), createStage, {
      boardId: board.id,
      name: 'Aguardando Estimativa',
      timeBehaviour: 'not_counting',
    });
    const projectId = await createTestProject(db, admin, 'Portal');
    const { result: task } = await executeCommand(db, as(admin), createTask, {
      boardId: board.id,
      projectId,
      title: 'Ajustar o relatório de vendas',
    });
    await executeCommand(db, as(admin), deleteTask, { number: task.number });

    const { status, body } = await logOf('?action=taskDeleted');
    expect(status).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      action: 'taskDeleted',
      actor: { kind: 'person', name: 'Ana Admin' },
      description: {
        key: 'taskDeleted',
        values: { number: task.number, title: 'Ajustar o relatório de vendas' },
      },
    });

    const all = await logOf();
    const types = sentencesOf(all.body).map((sentence) => sentence.key);
    expect(types).toContain('stageCreated');
    expect(types).not.toContain('taskCreated');
    for (const item of all.body.items) {
      expect(JSON.stringify(item.description.values)).not.toMatch(ULID);
      expect(String(item.actor.name)).not.toMatch(ULID);
    }
  });

  test('lists the reasons a day is justified with, but not each one moved in the list', async () => {
    const add = async (name: string) =>
      (await executeCommand(db, as(admin), createJustificationReason, { name })).result.id;
    const medical = await add('Atestado médico');
    const training = await add('Treinamento');
    await executeCommand(db, as(admin), orderJustificationReasons, {
      reasonIds: [training, medical],
    });
    await executeCommand(db, as(admin), updateJustificationReason, {
      id: medical,
      changes: { name: 'Atestado' },
    });
    await executeCommand(db, as(admin), updateJustificationReason, {
      id: training,
      changes: { isArchived: true },
    });

    const created = await logOf('?action=justificationReasonCreated');
    expect(sentencesOf(created.body)).toEqual([
      { key: 'justificationReasonCreated', name: 'Treinamento' },
      { key: 'justificationReasonCreated', name: 'Atestado médico' },
    ]);
    const changed = await logOf('?action=justificationReasonChanged');
    expect(sentencesOf(changed.body)).toEqual([
      { key: 'justificationReasonArchived', name: 'Treinamento' },
      { key: 'justificationReasonRenamed', from: 'Atestado médico', to: 'Atestado' },
    ]);
  });

  test('a stage of a board deleted since still names the board it was on', async () => {
    const { result } = await executeCommand(db, as(admin), createBoard, { name: 'Protótipos' });
    await executeCommand(db, as(admin), createStage, {
      boardId: result.board.id,
      name: 'Rascunho',
      timeBehaviour: 'not_counting',
    });
    await executeCommand(db, as(admin), deleteBoard, { id: result.board.id });

    const { body } = await logOf('?action=stageCreated');
    expect(sentencesOf(body)).toContainEqual({
      key: 'stageCreated',
      stage: 'Rascunho',
      board: 'Protótipos',
    });
    const deleted = await logOf('?action=boardDeleted');
    expect(sentencesOf(deleted.body)).toContainEqual({ key: 'boardDeleted', name: 'Protótipos' });
  });

  test('people and teams: deactivated, leader added', async () => {
    const person = await createTestUser(db, admin, { name: 'Bia Lima' });
    await executeCommand(db, as(admin), updateUser, {
      id: person.id,
      changes: { isActive: false },
    });
    const { result: team } = await executeCommand(db, as(admin), createTeam, { name: 'Suporte' });
    await executeCommand(db, as(admin), addTeamMember, {
      teamId: team.id,
      userId: member.id,
      isManager: true,
    });

    const users = await logOf('?action=userChanged');
    expect(sentencesOf(users.body)).toContainEqual({ key: 'userDeactivated', person: 'Bia Lima' });
    const teams = await logOf('?action=teamChanged');
    expect(sentencesOf(teams.body)).toContainEqual({
      key: 'teamLeaderAdded',
      person: 'Márcio Membro',
      team: 'Suporte',
    });
  });

  test('by person: only what that person did; Sistema: what our own code did', async () => {
    const systemEvent = await insertEvent({ actorType: 'system', occurredAt: new Date() });

    const byMember = await logOf(`?actor=${member.id}`);
    expect(byMember.body.items).toEqual([]);
    const byAdmin = await logOf(`?actor=${admin.id}`);
    expect(byAdmin.body.total).toBeGreaterThan(0);
    expect(byAdmin.body.items.every((item: any) => item.actor.name === 'Ana Admin')).toBe(true);
    const bySystem = await logOf('?actor=system');
    expect(bySystem.body.items.map((item: any) => item.id)).toContain(systemEvent);
    expect(bySystem.body.items[0].actor).toEqual({ kind: 'system', name: null });
  });

  test('what the Runrun.it import wrote is left out, total included', async () => {
    const before = await logOf();
    const byImport = await insertEvent({ actorType: 'importer', occurredAt: new Date() });

    const after = await logOf();
    expect(after.body.items.map((item: any) => item.id)).not.toContain(byImport);
    expect(after.body.total).toBe(before.body.total);
    const bySystem = await logOf('?actor=system');
    expect(bySystem.body.items.map((item: any) => item.id)).not.toContain(byImport);
  });

  test("the system's profile conversion is listed as Sistema, an importer's event of the same kind is not", async () => {
    await db.insert(permissionProfiles).values({
      id: newId(),
      companyId: admin.companyId,
      name: 'Perfil antigo do log',
      description: '',
    });
    await convertProfilesOfEveryCompany(db);
    const byImport = await insertEvent({
      actorType: 'importer',
      occurredAt: new Date(),
      type: 'justification_reason.created',
    });

    const converted = await logOf('?action=profileChanged&actor=system');
    const sentence = sentencesOf(converted.body).find(
      (item) => item.key === 'profileConverted' && (item as any).profile === 'Perfil antigo do log',
    );
    expect(sentence).toBeDefined();
    expect(converted.body.items[0].actor).toEqual({ kind: 'system', name: null });
    const reasons = await logOf('?action=justificationReasonCreated');
    expect(reasons.body.items.map((item: any) => item.id)).not.toContain(byImport);
  });

  test('the period is in days of the company time zone, both included', async () => {
    // 02:30 UTC on 1 March is still 28 February in São Paulo (UTC-3).
    const lateEvening = await insertEvent({ occurredAt: new Date('2026-03-01T02:30:00Z') });
    const nextMorning = await insertEvent({ occurredAt: new Date('2026-03-01T12:00:00Z') });

    const february = await logOf('?from=2026-02-28&to=2026-02-28');
    expect(february.body.items.map((item: any) => item.id)).toEqual([lateEvening]);
    const march = await logOf('?from=2026-03-01&to=2026-03-01');
    expect(march.body.items.map((item: any) => item.id)).toEqual([nextMorning]);
    expect(march.body.timeZone).toBe('America/Sao_Paulo');
  });

  test('pages of 25 with the total, newest first, or oldest first when asked', async () => {
    const first = new Date('2025-01-01T12:00:00Z').getTime();
    const ids: string[] = [];
    for (let minute = 0; minute < 30; minute += 1) {
      ids.push(
        await insertEvent({ occurredAt: new Date(first + minute * 60_000), name: `T${minute}` }),
      );
    }
    const period = '&from=2025-01-01&to=2025-01-01';

    const page1 = await logOf(`?page=1${period}`);
    const page2 = await logOf(`?page=2${period}`);
    expect(page1.body).toMatchObject({ total: 30, page: 1, pageSize: 25 });
    expect(page1.body.items.map((item: any) => item.id)).toEqual(ids.toReversed().slice(0, 25));
    expect(page2.body.items.map((item: any) => item.id)).toEqual(ids.toReversed().slice(25));
    const oldest = await logOf(`?sort=oldest${period}`);
    expect(oldest.body.items[0].id).toBe(ids[0]);
  });

  test("Manter's nightly removal of old backups is left out; an administrator's Excluir is listed", async () => {
    const backupDeleted = async (reason: 'retention' | 'by_hand', actorType: 'system' | 'user') => {
      const id = newId();
      await db.insert(events).values({
        id,
        companyId: admin.companyId,
        type: 'backup.deleted',
        entityType: 'backup',
        entityId: newId(),
        actorType,
        actorId: actorType === 'user' ? admin.id : actorType,
        payload: { fileName: 'axion-flow-backup-2024-05-01-0230.tar', reason },
        occurredAt: new Date('2024-05-02T12:00:00Z'),
      });
      return id;
    };
    // Ruling R8: the worker's routine is the same every night, and the tab shows it.
    await backupDeleted('retention', 'system');
    const byHand = await backupDeleted('by_hand', 'user');

    const { body } = await logOf('?from=2024-05-02&to=2024-05-02');

    expect(body.items.map((item: any) => item.id)).toEqual([byHand]);
    expect(body.total).toBe(1);
  });

  test('another company sees only its own log', async () => {
    const other = await seedCompany(db, { name: 'Outra Empresa' });
    const otherCookie = await loginAs(app, other.admin);

    const { body } = await logOf('?action=teamChanged', otherCookie);
    expect(body.items).toEqual([]);
  });
});

/**
 * A tag created in the admin's company at `occurredAt`, written straight to `events` (commands
 * write the current time): for the period and paging tests.
 */
async function insertEvent(options: {
  occurredAt: Date;
  actorType?: 'user' | 'system' | 'importer';
  name?: string;
  type?: 'tag.created' | 'justification_reason.created';
}): Promise<string> {
  const id = newId();
  const actorType = options.actorType ?? 'user';
  await db.insert(events).values({
    id,
    companyId: admin.companyId,
    type: options.type ?? 'tag.created',
    entityType: options.type ? 'justification_reason' : 'tag',
    entityId: newId(),
    actorType,
    actorId: actorType === 'user' ? admin.id : actorType,
    payload: { after: { name: options.name ?? 'Cliente VIP', color: null, isArchived: false } },
    occurredAt: options.occurredAt,
  });
  return id;
}
