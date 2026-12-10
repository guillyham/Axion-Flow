// The readable report layer (migration 0015, docs/database.md): a small company built with raw
// inserts, its history written as the commands write it (payloads checked against the event
// catalogue), then every `report_*` view read the way a spreadsheet reads it, as plain values.
import { eventPayloads, newId, type EventType } from '@rr/shared';
import type { Client as Connection, QueryResultRow as RowDataPacket } from 'pg';
import { reportTestClient } from './report-test-client.js';
import type { Db } from './client.js';
import { eq } from 'drizzle-orm';
import {
  boardMembers,
  boardOrganizeOrder,
  boardTeams,
  boards,
  boardStages,
  clients,
  companies,
  events,
  justificationReasons,
  projects,
  projectViewers,
  projectViewerTeams,
  tags,
  taskAssignees,
  taskComments,
  taskFollowers,
  taskFollowups,
  taskPlannedEstimates,
  tasks,
  taskTags,
  taskTypes,
  teamMembers,
  teams,
  users,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
/** A plain connection that reads dates as text, like a spreadsheet does (report-test-client.ts). */
let reader: Connection;

const ids = {
  company: newId(),
  ana: newId(),
  bruno: newId(),
  carla: newId(),
  rui: newId(),
  team: newId(),
  supportTeam: newId(),
  marketing: newId(),
  support: newId(),
  backlog: newId(),
  working: newId(),
  paused: newId(),
  delivered: newId(),
  aborted: newId(),
  supportBacklog: newId(),
  client: newId(),
  project: newId(),
  design: newId(),
  review: newId(),
  logo: newId(),
  logoReview: newId(),
  deletedTask: newId(),
  renamedThenDeleted: newId(),
  urgentTag: newId(),
  comment: newId(),
};

let sequence = 0;

/** Writes one event the way `executeCommand` does, after checking its payload. */
async function recordEvent(
  type: EventType,
  entityId: string,
  payload: unknown,
  occurredAt: string,
  actor: { type: string; id: string } = { type: 'user', id: ids.ana },
) {
  eventPayloads[type].parse(payload);
  sequence += 1;
  await db.insert(events).values({
    id: newId(),
    companyId: ids.company,
    type,
    entityType: type.split('.')[0]!,
    entityId,
    actorType: actor.type,
    actorId: actor.id,
    payload,
    occurredAt: new Date(occurredAt),
  });
}

async function viewRows(view: string, where = '', values: unknown[] = []) {
  const { rows: rows } = await reader.query<RowDataPacket>(
    `SELECT * FROM ${view} ${where}`,
    values,
  );
  return rows.map((row) => ({ ...row }));
}

const DESCRIPTION_HTML =
  '<p>Logo <strong>nova</strong> &amp; moderna</p><ul><li><p>azul</p></li><li><p>verde</p></li></ul><p>Até&nbsp;sexta</p>';

beforeAll(async () => {
  const testDb = await createTestDb();
  ({ db, drop } = testDb);
  reader = await reportTestClient(testDb.url);

  await db
    .insert(companies)
    .values({ id: ids.company, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  const profiles = {
    admin: await builtInProfileIdFor(db, ids.company, 'admin'),
    member: await builtInProfileIdFor(db, ids.company, 'member'),
    guest: await builtInProfileIdFor(db, ids.company, 'guest'),
  };
  await db.insert(users).values([
    {
      id: ids.ana,
      companyId: ids.company,
      username: 'ana',
      email: 'ana@fluxo.test',
      name: 'Ana Souza',
      role: 'admin',
      profileId: profiles.admin,
      passwordHash: 'secret-password-hash',
    },
    {
      id: ids.bruno,
      companyId: ids.company,
      username: 'bruno',
      email: 'bruno@fluxo.test',
      name: 'Bruno Lima',
      role: 'member',
      profileId: profiles.member,
    },
    {
      id: ids.carla,
      companyId: ids.company,
      // No email: it is optional since login is by username.
      username: 'carla',
      name: 'Carla Dias',
      role: 'guest',
      profileId: profiles.guest,
      isActive: false,
    },
    {
      id: ids.rui,
      companyId: ids.company,
      // A former person: deactivated in Runrun.it before the import, which brought him in for his comments.
      username: 'rui',
      name: 'Rui Antigo',
      role: 'member',
      profileId: profiles.member,
      isActive: false,
    },
  ]);
  await db.insert(teams).values([
    { id: ids.team, companyId: ids.company, name: 'Criação' },
    { id: ids.supportTeam, companyId: ids.company, name: 'Atendimento' },
  ]);
  await db.insert(teamMembers).values([
    { teamId: ids.team, userId: ids.ana, companyId: ids.company, isManager: true },
    { teamId: ids.team, userId: ids.bruno, companyId: ids.company },
  ]);
  await db.insert(boards).values([
    { id: ids.marketing, companyId: ids.company, name: 'Marketing' },
    { id: ids.support, companyId: ids.company, name: 'Suporte', isLocked: true },
  ]);
  // Marketing is open to two teams; Suporte to none.
  await db.insert(boardTeams).values([
    { boardId: ids.marketing, teamId: ids.team, companyId: ids.company },
    { boardId: ids.marketing, teamId: ids.supportTeam, companyId: ids.company },
  ]);
  await db
    .insert(boardMembers)
    .values({ boardId: ids.support, userId: ids.bruno, companyId: ids.company });
  await db.insert(boardStages).values([
    {
      id: ids.backlog,
      companyId: ids.company,
      boardId: ids.marketing,
      name: 'Backlog',
      position: 'a0',
      isFixed: true,
    },
    {
      id: ids.working,
      companyId: ids.company,
      boardId: ids.marketing,
      name: 'Trabalhando',
      position: 'a1',
      timeBehaviour: 'counting',
    },
    {
      id: ids.paused,
      companyId: ids.company,
      boardId: ids.marketing,
      name: 'Pausado',
      position: 'a2',
      timeBehaviour: 'paused',
    },
    {
      id: ids.delivered,
      companyId: ids.company,
      boardId: ids.marketing,
      name: 'Entregue',
      position: 'a3',
      timeBehaviour: 'done',
    },
    {
      id: ids.aborted,
      companyId: ids.company,
      boardId: ids.marketing,
      name: 'Abortada',
      position: 'a4',
      timeBehaviour: 'done',
      isAborted: true,
    },
    {
      id: ids.supportBacklog,
      companyId: ids.company,
      boardId: ids.support,
      name: 'Backlog',
      position: 'a0',
      isFixed: true,
    },
  ]);
  await db
    .insert(clients)
    .values({ id: ids.client, companyId: ids.company, name: 'Padaria Pão Quente', code: 'PPQ-01' });
  await db.insert(projects).values({
    id: ids.project,
    companyId: ids.company,
    clientId: ids.client,
    name: 'Site novo',
    startsOn: '2026-01-05',
    desiredDueOn: '2026-02-27',
    isVisibleToEveryone: false,
  });
  // Restricted to Bruno and the Atendimento team (Configurações › Visibilidade).
  await db.insert(projectViewers).values({
    projectId: ids.project,
    userId: ids.bruno,
    companyId: ids.company,
    createdAt: new Date('2026-01-05T12:00:00Z'),
  });
  await db.insert(projectViewerTeams).values({
    projectId: ids.project,
    teamId: ids.supportTeam,
    companyId: ids.company,
    createdAt: new Date('2026-01-05T12:00:00Z'),
  });
  await db.insert(taskTypes).values([
    { id: ids.design, companyId: ids.company, name: 'Design', standardEffortMinutes: 90 },
    {
      id: ids.review,
      companyId: ids.company,
      name: 'Revisão',
      shortName: 'REV',
      isChainable: true,
      workKind: 'review',
    },
  ]);
  await db.insert(tags).values({ id: ids.urgentTag, companyId: ids.company, name: 'Cliente VIP' });

  await db.insert(tasks).values([
    {
      id: ids.logo,
      companyId: ids.company,
      number: 1,
      title: 'Criar logo',
      boardId: ids.marketing,
      stageId: ids.delivered,
      projectId: ids.project,
      typeId: ids.design,
      position: 'a0',
      isUrgent: true,
      createdBy: ids.ana,
      description: DESCRIPTION_HTML,
      // 13:00 UTC is 10:00 in São Paulo (UTC−3, no daylight saving time since 2019).
      createdAt: new Date('2026-01-15T13:00:00.000Z'),
      // January 2018 had daylight saving time in São Paulo (UTC−2): 12:00 UTC is 10:00 there.
      desiredDueAt: new Date('2018-01-10T12:00:00.000Z'),
      estimateMinutes: 90,
    },
    {
      id: ids.logoReview,
      companyId: ids.company,
      number: 2,
      title: '[REV] 1 - Criar logo',
      boardId: ids.support,
      stageId: ids.supportBacklog,
      typeId: ids.review,
      position: 'a0',
      createdBy: ids.bruno,
      mainTaskId: ids.logo,
      // Made from a task that was deleted since: only its number is left.
      createdFromTaskNumber: 7,
      createdAt: new Date('2026-01-20T12:00:00.000Z'),
      desiredStartAt: new Date('2026-01-21T03:00:00.000Z'),
      isOngoing: true,
    },
  ]);
  await db.insert(taskAssignees).values([
    { taskId: ids.logo, userId: ids.bruno, position: 1 },
    { taskId: ids.logo, userId: ids.ana, position: 0 },
    { taskId: ids.logoReview, userId: ids.bruno, position: 0 },
  ]);
  await db.insert(taskTags).values({ taskId: ids.logo, tagId: ids.urgentTag });
  await db.insert(taskFollowers).values({
    taskId: ids.logo,
    userId: ids.carla,
    createdAt: new Date('2026-01-22T15:00:00.000Z'),
  });
  await db.insert(taskFollowups).values({
    companyId: ids.company,
    taskId: ids.logo,
    round: 1,
    position: 0,
    typeId: ids.review,
    createdTaskId: ids.logoReview,
    plannedAssigneeId: ids.bruno,
  });
  // Planejamento picked Carla for the logo's Revisão, with no hours yet.
  await db.insert(taskPlannedEstimates).values({
    companyId: ids.company,
    taskId: ids.logo,
    taskTypeId: ids.review,
    estimateMinutes: null,
    plannedAssigneeId: ids.carla,
    setBy: ids.ana,
    setAt: new Date('2026-01-16T13:00:00.000Z'),
  });
  await db.insert(taskComments).values({
    id: ids.comment,
    companyId: ids.company,
    taskId: ids.logo,
    authorId: ids.bruno,
    body: 'Ficou ótimo!\nPode entregar.',
    mentions: [],
    createdAt: new Date('2026-01-17T15:30:00.000Z'),
  });

  // Task 1: created as "Logo", renamed, assigned, worked on, delivered, reopened, delivered again.
  await recordEvent(
    'task.created',
    ids.logo,
    {
      after: {
        number: 1,
        boardId: ids.marketing,
        stageId: ids.backlog,
        position: 'a0',
        isClosed: false,
        createdBy: ids.ana,
        title: 'Logo',
        projectId: ids.project,
        typeId: ids.design,
        desiredStartAt: null,
        desiredDueAt: '2018-01-10T12:00:00.000Z',
        isUrgent: true,
        description: DESCRIPTION_HTML,
      },
    },
    '2026-01-15T13:00:00.000Z',
  );
  await recordEvent('task.assigned', ids.logo, { userId: ids.ana }, '2026-01-15T13:00:00.000Z');
  await recordEvent('task.assigned', ids.logo, { userId: ids.bruno }, '2026-01-15T13:00:00.000Z');
  await recordEvent(
    'task.updated',
    ids.logo,
    { before: { title: 'Logo' }, after: { title: 'Criar logo' } },
    '2026-01-15T13:05:00.000Z',
  );
  await recordEvent(
    'task.tags_set',
    ids.logo,
    { before: [], after: [ids.urgentTag] },
    '2026-01-15T13:06:00.000Z',
  );
  await recordEvent(
    'task.moved',
    ids.logo,
    {
      fromStageId: ids.backlog,
      toStageId: ids.working,
      fromPosition: 'a0',
      toPosition: 'a0',
    },
    '2026-01-16T12:00:00.000Z',
    { type: 'user', id: ids.bruno },
  );
  await recordEvent(
    'task.moved',
    ids.logo,
    {
      fromStageId: ids.working,
      toStageId: ids.delivered,
      fromPosition: 'a0',
      toPosition: 'a0',
    },
    '2026-01-17T12:00:00.000Z',
    { type: 'user', id: ids.bruno },
  );
  await recordEvent(
    'comment.created',
    ids.comment,
    {
      after: {
        taskId: ids.logo,
        authorId: ids.bruno,
        body: 'Ficou ótimo!\nPode entregar.',
        mentions: [],
        copyOfCommentId: null,
      },
    },
    '2026-01-17T15:30:00.000Z',
    { type: 'user', id: ids.bruno },
  );
  await recordEvent(
    'task.moved',
    ids.logo,
    {
      fromStageId: ids.delivered,
      toStageId: ids.working,
      fromPosition: 'a0',
      toPosition: 'a0',
    },
    '2026-01-18T12:00:00.000Z',
  );
  await recordEvent(
    'task.reopened',
    ids.logo,
    {
      fromStageId: ids.delivered,
      toStageId: ids.working,
      finishedAt: '2026-01-17T12:00:00.000Z',
      reason: 'change_requested',
      note: 'O cliente quer azul',
    },
    '2026-01-18T12:00:00.000Z',
  );
  await recordEvent(
    'task.moved',
    ids.logo,
    {
      fromStageId: ids.working,
      toStageId: ids.delivered,
      fromPosition: 'a0',
      toPosition: 'a0',
    },
    '2026-01-19T18:45:00.000Z',
    { type: 'user', id: ids.bruno },
  );

  // Task 2: the review follow-up, created by the chain, then moved to the Suporte board.
  await recordEvent(
    'task.created',
    ids.logoReview,
    {
      after: {
        number: 2,
        boardId: ids.marketing,
        stageId: ids.backlog,
        position: 'a1',
        isClosed: false,
        createdBy: ids.bruno,
        title: '[REV] 1 - Criar logo',
        projectId: null,
        typeId: ids.review,
        desiredStartAt: '2026-01-21T03:00:00.000Z',
        desiredDueAt: null,
        isUrgent: false,
        mainTaskId: ids.logo,
      },
    },
    '2026-01-20T12:00:00.000Z',
    { type: 'user', id: ids.bruno },
  );
  await recordEvent(
    'followup.created',
    ids.logoReview,
    {
      followupId: newId(),
      mainTaskId: ids.logo,
      position: 0,
      round: 1,
      typeId: ids.review,
    },
    '2026-01-20T12:00:00.000Z',
    { type: 'user', id: ids.bruno },
  );
  await recordEvent(
    'task.moved',
    ids.logoReview,
    {
      fromStageId: ids.backlog,
      toStageId: ids.supportBacklog,
      fromPosition: 'a1',
      toPosition: 'a0',
      fromBoardId: ids.marketing,
      toBoardId: ids.support,
    },
    '2026-01-20T12:30:00.000Z',
    { type: 'importer', id: 'runrunit' },
  );

  // Task 3: created, then deleted. Deletes are hard deletes, so it has no row left, only events.
  await recordEvent(
    'task.created',
    ids.deletedTask,
    {
      after: {
        number: 3,
        boardId: ids.marketing,
        stageId: ids.backlog,
        position: 'a2',
        isClosed: false,
        createdBy: ids.ana,
        title: 'Rascunho apagado',
        projectId: null,
        typeId: null,
        desiredStartAt: null,
        desiredDueAt: null,
        isUrgent: false,
      },
    },
    '2026-01-21T12:00:00.000Z',
  );
  await recordEvent(
    'task.updated',
    ids.deletedTask,
    { before: { title: 'Rascunho apagado' }, after: { title: 'Rascunho final' } },
    '2026-01-21T12:05:00.000Z',
  );
  await recordEvent('task.deleted', ids.deletedTask, { number: 3 }, '2026-01-21T12:10:00.000Z');
  // Task 2 had been created from task 3: deleting 3 cuts that link (migration 0017's
  // `task.link_cut`). Written raw: this catalogue does not know the type yet.
  sequence += 1;
  await db.insert(events).values({
    id: newId(),
    companyId: ids.company,
    type: 'task.link_cut',
    entityType: 'task',
    entityId: ids.logoReview,
    actorType: 'user',
    actorId: ids.ana,
    payload: { link: 'created_from', deletedTaskNumber: 3 },
    occurredAt: new Date('2026-01-21T12:10:00.000Z'),
  });

  // Task 4: renamed, then deleted with the snapshot hard deletes write (migration 0017,
  // `{ number, snapshot: { title, … } }`). Written raw: this catalogue still knows only `{ number }`.
  await recordEvent(
    'task.created',
    ids.renamedThenDeleted,
    {
      after: {
        number: 4,
        boardId: ids.marketing,
        stageId: ids.backlog,
        position: 'a3',
        isClosed: false,
        createdBy: ids.ana,
        title: 'Título antigo',
        projectId: null,
        typeId: null,
        desiredStartAt: null,
        desiredDueAt: null,
        isUrgent: false,
      },
    },
    '2026-01-22T12:00:00.000Z',
  );
  sequence += 1;
  await db.insert(events).values({
    id: newId(),
    companyId: ids.company,
    type: 'task.deleted',
    entityType: 'task',
    entityId: ids.renamedThenDeleted,
    actorType: 'user',
    actorId: ids.ana,
    payload: { number: 4, snapshot: { title: 'Título final', boardName: 'Marketing' } },
    occurredAt: new Date('2026-01-22T12:10:00.000Z'),
  });

  // Task 1 got its estimate; task 2 was made ongoing.
  await recordEvent(
    'task.updated',
    ids.logo,
    { before: { estimateMinutes: null }, after: { estimateMinutes: 90 } },
    '2026-01-23T12:00:00.000Z',
  );
  await recordEvent(
    'task.updated',
    ids.logoReview,
    { before: { isOngoing: false }, after: { isOngoing: true } },
    '2026-01-23T12:05:00.000Z',
  );
});

afterAll(async () => {
  await reader?.end();
  await drop?.();
});

describe('report_tasks', () => {
  test('shows one row per task that is not deleted, with names instead of ids', async () => {
    const rows = await viewRows('report_tasks', 'ORDER BY task_number');

    expect(rows.map((row) => row.task_number)).toEqual([1, 2]);
    expect(rows[0]).toMatchObject({
      task_number: 1,
      title: 'Criar logo',
      board: 'Marketing',
      stage: 'Entregue',
      stage_kind: 'Entregue',
      project: 'Site novo',
      client: 'Padaria Pão Quente',
      task_type: 'Design',
      is_urgent: 'Sim',
      is_closed: 'Não',
      is_delivered: 'Sim',
      assignees: 'Ana Souza, Bruno Lima',
      created_by: 'Ana Souza',
      tags: 'Cliente VIP',
      comment_count: 1,
      reopen_count: 1,
      type_standard_effort_hours: '1.50',
      estimate_hours: '1.50',
      is_ongoing: 'Não',
      chain_main_task_number: 1,
      chain_round: 1,
      company_name: 'Agência Fluxo',
      task_id: ids.logo,
      board_id: ids.marketing,
      stage_id: ids.delivered,
      project_id: ids.project,
      client_id: ids.client,
      task_type_id: ids.design,
      company_id: ids.company,
    });
    expect(rows[1]).toMatchObject({
      task_number: 2,
      board: 'Suporte',
      stage: 'Backlog',
      stage_kind: 'Sem cronômetro',
      project: null,
      client: null,
      is_delivered: 'Não',
      delivered_at: null,
      assignees: 'Bruno Lima',
      created_by: 'Bruno Lima',
      comment_count: 0,
      reopen_count: 0,
      estimate_hours: null,
      is_ongoing: 'Sim',
      chain_main_task_number: 1,
      chain_round: 1,
    });
  });

  test('says whether the task’s Tarefas encadeadas are on, the default, or switched off', async () => {
    await db.update(tasks).set({ isChainEnabled: false }).where(eq(tasks.id, ids.logo));
    try {
      const rows = await viewRows('report_tasks', 'ORDER BY task_number');

      expect(rows.map((row) => row.is_chain_enabled)).toEqual(['Não', 'Sim']);
    } finally {
      await db.update(tasks).set({ isChainEnabled: true }).where(eq(tasks.id, ids.logo));
    }
  });

  test('shows times in the company time zone, daylight saving time included', async () => {
    const [logo, review] = await viewRows('report_tasks', 'ORDER BY task_number');

    expect(logo!.created_at).toBe('2026-01-15 10:00:00.000');
    // 2018-01-10 12:00 UTC fell in Brazilian summer time (UTC−2).
    expect(logo!.desired_due_at).toBe('2018-01-10 10:00:00.000');
    expect(logo!.desired_start_at).toBeNull();
    // The last time it went into the done stage it sits in: after the reopen.
    expect(logo!.delivered_at).toBe('2026-01-19 15:45:00.000');
    // 03:00 UTC is still the day before in São Paulo.
    expect(review!.desired_start_at).toBe('2026-01-21 00:00:00.000');
  });

  test('names the task each one was made from, even once that task is deleted', async () => {
    const rows = await viewRows('report_tasks', 'ORDER BY task_number');

    expect(rows.map((row) => row.created_from_task_number)).toEqual([null, 7]);
  });

  test('gives the description as plain text, without HTML', async () => {
    const [logo] = await viewRows('report_tasks', 'WHERE task_number = 1');

    expect(logo!.description_text).toBe('Logo nova & moderna\n- azul\n- verde\nAté sexta');
  });
});

test('report_task_reopenings has one row per reopening, with its reason and how long after the delivery', async () => {
  const rows = await viewRows('report_task_reopenings');

  expect(rows).toEqual([
    {
      task_number: 1,
      task_title: 'Criar logo',
      board: 'Marketing',
      project: 'Site novo',
      client: 'Padaria Pão Quente',
      reopened_by: 'Ana Souza',
      // 12:00 UTC is 09:00 in São Paulo.
      reopened_at: '2026-01-18 09:00:00.000',
      finished_at: '2026-01-17 09:00:00.000',
      hours_from_finish_to_reopen: '24.00',
      from_stage: 'Entregue',
      from_stage_kind: 'Entregue',
      to_stage: 'Trabalhando',
      reason: 'Mudança pedida',
      reason_note: 'O cliente quer azul',
      company_name: 'Agência Fluxo',
      task_id: ids.logo,
      board_id: ids.marketing,
      project_id: ids.project,
      client_id: ids.client,
      reopened_by_user_id: ids.ana,
      event_id: expect.any(String),
      company_id: ids.company,
    },
  ]);
});

test('report_task_assignees shows one row per task and person, in order', async () => {
  const rows = await viewRows('report_task_assignees', 'ORDER BY task_number, assignee_order');

  expect(rows.map((row) => [row.task_number, row.person, row.assignee_order])).toEqual([
    [1, 'Ana Souza', 1],
    [1, 'Bruno Lima', 2],
    [2, 'Bruno Lima', 1],
  ]);
  expect(rows[0]).toMatchObject({
    task_title: 'Criar logo',
    person_username: 'ana',
    person_email: 'ana@fluxo.test',
    board: 'Marketing',
    stage: 'Entregue',
    is_delivered: 'Sim',
    project: 'Site novo',
    client: 'Padaria Pão Quente',
    desired_due_at: '2018-01-10 10:00:00.000',
    company_name: 'Agência Fluxo',
    task_id: ids.logo,
    user_id: ids.ana,
    company_id: ids.company,
  });
});

test('report_comments shows the comments that are not deleted, as plain text', async () => {
  const rows = await viewRows('report_comments');

  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    task_number: 1,
    task_title: 'Criar logo',
    author: 'Bruno Lima',
    written_at: '2026-01-17 12:30:00.000',
    edited_at: null,
    comment_text: 'Ficou ótimo!\nPode entregar.',
    is_copy: 'Não',
    company_name: 'Agência Fluxo',
    comment_id: ids.comment,
    task_id: ids.logo,
    author_id: ids.bruno,
    company_id: ids.company,
  });
});

test('report_task_history says what happened to each task, in words', async () => {
  const rows = await viewRows('report_task_history', 'ORDER BY event_sequence');

  expect(
    rows.map((row) => [row.task_number, row.done_by, row.action, row.from_value, row.to_value]),
  ).toEqual([
    [1, 'Ana Souza', 'Criou a tarefa', null, 'Backlog'],
    [1, 'Ana Souza', 'Alocou', null, 'Ana Souza'],
    [1, 'Ana Souza', 'Alocou', null, 'Bruno Lima'],
    [1, 'Ana Souza', 'Alterou título', 'Logo', 'Criar logo'],
    [1, 'Ana Souza', 'Alterou as tags', null, 'Cliente VIP'],
    [1, 'Bruno Lima', 'Mudou de etapa', 'Backlog', 'Trabalhando'],
    [1, 'Bruno Lima', 'Entregou', 'Trabalhando', 'Entregue'],
    [1, 'Bruno Lima', 'Comentou', null, null],
    [1, 'Ana Souza', 'Reabriu', 'Entregue', 'Trabalhando'],
    [1, 'Ana Souza', 'Motivo da reabertura', null, 'Mudança pedida: O cliente quer azul'],
    [1, 'Bruno Lima', 'Entregou', 'Trabalhando', 'Entregue'],
    [2, 'Bruno Lima', 'Criou a tarefa', null, 'Backlog'],
    [2, 'Bruno Lima', 'Criada pela cadeia', '#1', null],
    [2, 'Importação do Runrun.it', 'Mudou de quadro', 'Marketing › Backlog', 'Suporte › Backlog'],
    [3, 'Ana Souza', 'Criou a tarefa', null, 'Backlog'],
    [3, 'Ana Souza', 'Alterou título', 'Rascunho apagado', 'Rascunho final'],
    [3, 'Ana Souza', 'Apagou a tarefa', null, null],
    [2, 'Ana Souza', 'Tarefa de origem apagada', '#3', null],
    [4, 'Ana Souza', 'Criou a tarefa', null, 'Backlog'],
    [4, 'Ana Souza', 'Apagou a tarefa', null, null],
    [1, 'Ana Souza', 'Alterou estimativa', '(sem estimativa)', '1h30'],
    [2, 'Ana Souza', 'Alterou contínua', 'Não', 'Sim'],
  ]);
  expect(rows[6]).toMatchObject({
    task_title: 'Criar logo',
    is_task_deleted: 'Não',
    happened_at: '2026-01-17 09:00:00.000',
    event_type: 'task.moved',
    company_name: 'Agência Fluxo',
    task_id: ids.logo,
    actor_id: ids.bruno,
    company_id: ids.company,
  });
});

test('report_task_history keeps the history of a deleted task, read from its events', async () => {
  const rows = await viewRows(
    'report_task_history',
    'WHERE task_number = 3 ORDER BY event_sequence',
  );

  expect(rows.map((row) => [row.task_title, row.is_task_deleted, row.action])).toEqual([
    // Without a deletion snapshot, the last title its events gave it.
    ['Rascunho final', 'Sim', 'Criou a tarefa'],
    ['Rascunho final', 'Sim', 'Alterou título'],
    ['Rascunho final', 'Sim', 'Apagou a tarefa'],
  ]);
  expect(rows[1]).toMatchObject({
    happened_at: '2026-01-21 09:05:00.000',
    task_id: ids.deletedTask,
  });
});

test('a deleted task shows the title its deletion snapshot kept', async () => {
  const rows = await viewRows('report_task_history', 'WHERE task_number = 4');

  expect(rows.map((row) => row.task_title)).toEqual(['Título final', 'Título final']);
});

test('no report view reads a deleted_at column, which hard deletes remove', async () => {
  // deleted_at went with hard deletes; no report view may filter on it again.
  const { rows: views } = await db.$client.query<RowDataPacket>(
    `SELECT TABLE_NAME AS view_name, VIEW_DEFINITION AS definition FROM information_schema.VIEWS
     WHERE TABLE_SCHEMA = 'public' AND TABLE_NAME LIKE 'report\\_%'`,
  );

  expect(views.length).toBe(47);
  expect(views.filter((view) => String(view.definition).includes('deleted_at'))).toEqual([]);
});

test('report_people lists everyone with their role and teams, never their password', async () => {
  const rows = await viewRows('report_people', 'ORDER BY name');

  expect(rows.map((row) => [row.name, row.role, row.is_active, row.teams])).toEqual([
    ['Ana Souza', 'Administrador', 'Sim', 'Criação'],
    ['Bruno Lima', 'Membro', 'Sim', 'Criação'],
    ['Carla Dias', 'Convidado', 'Não', null],
    ['Rui Antigo', 'Membro', 'Não', null],
  ]);
  expect(rows[0]).toMatchObject({
    username: 'ana',
    email: 'ana@fluxo.test',
    company_name: 'Agência Fluxo',
    user_id: ids.ana,
  });
  expect(rows[2]).toMatchObject({ username: 'carla', email: null });
  for (const row of rows) expect(JSON.stringify(row)).not.toContain('secret-password-hash');
});

test('report_people tells former people (deactivated in Runrun.it before the import) from the others', async () => {
  await recordEvent(
    'user.imported',
    ids.rui,
    {
      source: 'runrunit',
      externalId: 'rui-antigo',
      isFormer: true,
      before: null,
      after: {
        username: 'rui',
        email: null,
        name: 'Rui Antigo',
        role: 'member',
        isActive: false,
        locale: 'pt-BR',
      },
    },
    '2026-11-28T10:00:00Z',
    { type: 'importer', id: 'importer' },
  );

  const rows = await viewRows('report_people', 'ORDER BY name');

  // Carla is inactive too, but she was deactivated here: she is not a former person.
  expect(rows.map((row) => [row.name, row.is_former_user])).toEqual([
    ['Ana Souza', 'Não'],
    ['Bruno Lima', 'Não'],
    ['Carla Dias', 'Não'],
    ['Rui Antigo', 'Sim'],
  ]);
});

test('report_people names each person’s permission profile', async () => {
  const rows = await viewRows('report_people', 'ORDER BY name');

  expect(rows.map((row) => [row.name, row.profile])).toEqual([
    ['Ana Souza', 'Administrador (P.O.)'],
    ['Bruno Lima', 'Membro'],
    ['Carla Dias', 'Convidado'],
    ['Rui Antigo', 'Membro'],
  ]);
});

test('report_permission_profiles lists each profile with its people and switches', async () => {
  const rows = await viewRows('report_permission_profiles', 'ORDER BY profile');

  expect(rows.map((row) => [row.profile, row.is_built_in, row.people_count, row.people])).toEqual([
    ['Administrador (P.O.)', 'Sim', 1, 'Ana Souza'],
    ['Convidado', 'Sim', 1, 'Carla Dias'],
    ['Gestor', 'Sim', 0, null],
    ['Membro', 'Sim', 2, 'Bruno Lima, Rui Antigo'],
  ]);
  const byName = new Map(rows.map((row) => [row.profile, row]));
  expect(byName.get('Administrador (P.O.)')?.permissions).toBe('Todas');
  expect(byName.get('Convidado')?.permissions).toBeNull();
  expect(String(byName.get('Membro')?.permissions)).toContain('tasks.create');
  expect(byName.get('Gestor')?.built_in_for_role).toBe('Gestor');
});

test('report_boards lists each board with its teams and stages in order, and says which are locked', async () => {
  const rows = await viewRows('report_boards', 'ORDER BY board');

  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    board: 'Marketing',
    teams: 'Atendimento, Criação',
    team_count: 2,
    stages: 'Backlog → Trabalhando → Pausado → Entregue → Abortada',
    stage_count: 5,
    open_task_count: 0,
    task_count: 1,
    is_locked: 'Não',
    company_name: 'Agência Fluxo',
    board_id: ids.marketing,
  });
  expect(rows[0]).not.toHaveProperty('team_id');
  expect(rows[1]).toMatchObject({
    board: 'Suporte',
    teams: null,
    team_count: 0,
    stages: 'Backlog',
    open_task_count: 1,
    member_count: 1,
    is_locked: 'Sim',
  });
});

test('report_board_organize_order lists the board order Organizar coluna keeps, first to last', async () => {
  await db.insert(boardOrganizeOrder).values([
    {
      boardId: ids.marketing,
      companyId: ids.company,
      place: 2,
      isUrgent: false,
      taskTypeId: ids.review,
      setBy: ids.ana,
      setAt: new Date('2026-12-09T13:00:00Z'),
    },
    {
      boardId: ids.marketing,
      companyId: ids.company,
      place: 1,
      isUrgent: true,
      taskTypeId: null,
      setBy: ids.ana,
      setAt: new Date('2026-12-09T13:00:00Z'),
    },
  ]);
  try {
    const rows = await viewRows('report_board_organize_order', 'ORDER BY board, place');

    expect(rows).toEqual([
      expect.objectContaining({
        company: 'Agência Fluxo',
        board: 'Marketing',
        place: 1,
        entry: 'Urgente',
        task_type: null,
        set_by: 'Ana Souza',
        set_at: '2026-12-09 10:00:00.000',
        board_id: ids.marketing,
        task_type_id: null,
        company_id: ids.company,
      }),
      expect.objectContaining({
        place: 2,
        entry: 'Revisão',
        task_type: 'Revisão',
        task_type_id: ids.review,
      }),
    ]);
  } finally {
    await db.delete(boardOrganizeOrder).where(eq(boardOrganizeOrder.boardId, ids.marketing));
  }
});

test('report_boards names the columns that put entering tasks in the board order by themselves', async () => {
  await db
    .update(boardStages)
    .set({ isOrganizedAutomatically: true })
    .where(eq(boardStages.id, ids.working));
  try {
    const rows = await viewRows('report_boards', 'ORDER BY board');

    expect(rows[0]).toMatchObject({
      board: 'Marketing',
      automatically_organized_stages: 'Trabalhando',
    });
    expect(rows[1]).toMatchObject({ board: 'Suporte', automatically_organized_stages: null });
  } finally {
    await db
      .update(boardStages)
      .set({ isOrganizedAutomatically: false })
      .where(eq(boardStages.id, ids.working));
  }
});

test('report_projects lists each project with its client', async () => {
  const rows = await viewRows('report_projects');

  expect(rows).toEqual([
    expect.objectContaining({
      project: 'Site novo',
      client: 'Padaria Pão Quente',
      is_closed: 'Não',
      is_client_active: 'Sim',
      visibility: 'Apenas pessoas selecionadas',
      chosen_people: 'Bruno Lima',
      chosen_teams: 'Atendimento',
      starts_on: '2026-01-05',
      desired_due_on: '2026-02-27',
      closed_at: null,
      task_count: 1,
      open_task_count: 0,
      not_assigned_task_count: 0,
      queued_task_count: 0,
      working_task_count: 0,
      delivered_task_count: 1,
      delivered_task_percent: '100.0',
      estimate_hours: '1.50',
      worked_hours: '0.00',
      worked_hours_percent: '0.0',
      // Delivered: nothing is left of its estimate, and no hour was worked.
      remaining_hours: '0.00',
      total_hours: '0.00',
      hours_percent: null,
      company_name: 'Agência Fluxo',
      project_id: ids.project,
      client_id: ids.client,
    }),
  ]);
  // Open, and its desired delivery (27/02/2026) is behind us.
  expect(rows[0]!.days_late).toBeGreaterThan(0);
});

test('report_clients lists each client with its projects and the totals of their tasks', async () => {
  const rows = await viewRows('report_clients');

  expect(rows).toEqual([
    expect.objectContaining({
      client: 'Padaria Pão Quente',
      code: 'PPQ-01',
      is_active: 'Sim',
      project_count: 1,
      open_project_count: 1,
      task_count: 1,
      delivered_task_count: 1,
      estimate_hours: '1.50',
      worked_hours: '0.00',
      remaining_hours: '0.00',
      total_hours: '0.00',
      company_name: 'Agência Fluxo',
      client_id: ids.client,
    }),
  ]);
});

test('report_project_viewers has one row per project and person or team chosen to see it', async () => {
  const rows = await viewRows('report_project_viewers', 'ORDER BY chosen_kind, chosen');

  expect(rows).toEqual([
    expect.objectContaining({
      project: 'Site novo',
      visibility: 'Apenas pessoas selecionadas',
      chosen_kind: 'Equipe',
      chosen: 'Atendimento',
      // 12:00 UTC is 09:00 in São Paulo.
      chosen_at: '2026-01-05 09:00:00.000',
      company_name: 'Agência Fluxo',
      project_id: ids.project,
      user_id: null,
      team_id: ids.supportTeam,
    }),
    expect.objectContaining({
      chosen_kind: 'Pessoa',
      chosen: 'Bruno Lima',
      user_id: ids.bruno,
      team_id: null,
    }),
  ]);
});

test('report_board_teams has one row per board and team that sees it', async () => {
  const rows = await viewRows('report_board_teams', 'ORDER BY board, team');

  expect(rows).toEqual([
    expect.objectContaining({
      board: 'Marketing',
      team: 'Atendimento',
      company_name: 'Agência Fluxo',
      board_id: ids.marketing,
      team_id: ids.supportTeam,
    }),
    expect.objectContaining({ board: 'Marketing', team: 'Criação', team_id: ids.team }),
  ]);
  expect(rows[0]!.given_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
});

test('report_task_followers has one row per task and person following it', async () => {
  const rows = await viewRows('report_task_followers');

  expect(rows).toEqual([
    expect.objectContaining({
      task_number: 1,
      task_title: 'Criar logo',
      person: 'Carla Dias',
      board: 'Marketing',
      can_edit: 'Não',
      // 15:00 UTC is noon in São Paulo.
      followed_at: '2026-01-22 12:00:00.000',
      company_name: 'Agência Fluxo',
      task_id: ids.logo,
      user_id: ids.carla,
      board_id: ids.marketing,
    }),
  ]);
});

test('report_task_types lists each type with its kind of work in words', async () => {
  const rows = await viewRows('report_task_types', 'ORDER BY task_type');

  expect(rows).toEqual([
    expect.objectContaining({
      company: 'Agência Fluxo',
      task_type: 'Design',
      work_kind: null,
      is_archived: 'Não',
      standard_effort_hours: '1.50',
      task_type_id: ids.design,
    }),
    expect.objectContaining({ task_type: 'Revisão', short_name: 'REV', work_kind: 'Revisão' }),
  ]);
});

test('report_planned_estimates names the person planning picked, even before any hours', async () => {
  const rows = await viewRows('report_planned_estimates');

  expect(rows).toEqual([
    expect.objectContaining({
      task_number: 1,
      planned_task_type: 'Revisão',
      planned_hours: null,
      planned_assignee: 'Carla Dias',
      set_by: 'Ana Souza',
      planned_assignee_id: ids.carla,
    }),
  ]);
});

test('report_task_followups names the person a step goes to when it is created', async () => {
  const rows = await viewRows('report_task_followups');

  expect(rows).toEqual([
    expect.objectContaining({
      main_task_number: 1,
      step_number: 1,
      task_type_name: 'Revisão',
      planned_assignee: 'Bruno Lima',
      created_task_number: 2,
      planned_assignee_id: ids.bruno,
    }),
  ]);
});

test('report_teams lists each team with its members', async () => {
  const rows = await viewRows('report_teams', 'ORDER BY team');

  expect(rows).toEqual([
    expect.objectContaining({ team: 'Atendimento', member_count: 0, board_count: 1 }),
    expect.objectContaining({
      team: 'Criação',
      is_archived: 'Não',
      is_locked: 'Não',
      members: 'Ana Souza, Bruno Lima',
      managers: 'Ana Souza',
      member_count: 2,
      board_count: 1,
      company_name: 'Agência Fluxo',
      team_id: ids.team,
    }),
  ]);
});

test('report_justification_reasons lists the reasons in their order, an archived one with none', async () => {
  const reason = { companyId: ids.company, createdAt: new Date('2026-01-12T12:00:00.000Z') };
  await db.insert(justificationReasons).values([
    { ...reason, name: 'Consulta médica', position: 2 },
    { ...reason, name: 'Atendimento externo', position: 1 },
    { ...reason, name: 'Greve', position: 3, isArchived: true },
  ]);

  const rows = await viewRows('report_justification_reasons', 'ORDER BY position');

  expect(rows).toEqual([
    expect.objectContaining({ reason: 'Atendimento externo', position: 1, is_archived: 'Não' }),
    expect.objectContaining({
      reason: 'Consulta médica',
      position: 2,
      created_at: '2026-01-12 09:00:00.000',
      company_name: 'Agência Fluxo',
      company_id: ids.company,
    }),
    expect.objectContaining({ reason: 'Greve', position: null, is_archived: 'Sim' }),
  ]);
});

test('no report view has a column for passwords, session tokens or API token secrets', async () => {
  const { rows: columns } = await reader.query<RowDataPacket>(
    `SELECT TABLE_NAME AS view_name, COLUMN_NAME AS column_name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = 'public' AND TABLE_NAME LIKE 'report\\_%'`,
  );

  expect(columns.length).toBeGreaterThan(50);
  const secret = columns.filter((column) => /password|token|hash|secret/i.test(column.column_name));
  expect(secret).toEqual([]);
});
