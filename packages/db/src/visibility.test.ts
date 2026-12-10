// Raw inserts on purpose: the commands that create boards, tasks and tokens live in apps/api
// (which depends on this package) and most do not exist yet. This file tests the policy itself.
import { AppError, newId, type Actor } from '@rr/shared';
import { asc, eq, inArray, type SQL } from 'drizzle-orm';
import type { Db } from './client.js';
import {
  apiTokens,
  attachments,
  boardMembers,
  boards,
  boardStages,
  boardTeams,
  clients,
  companies,
  notifications,
  projects,
  taskComments,
  taskFollowers,
  taskFollowups,
  tasks,
  taskTypes,
  teamMembers,
  teams,
  users,
} from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';
import {
  assertCanSee,
  canAdminBoard,
  canSee,
  activePeopleWhoSeeBoard,
  actorsWhoSeeBoard,
  actorsWhoSeeTask,
  canSeeBoard,
  canEditTask,
  canGrantTaskEdit,
  canSeeBoardOfTask,
  canSeeClientsAndProjects,
  canSeeTask,
  canSeeArchivedJustificationReasons,
  canSeeJustificationReasons,
  canSeeTags,
  canSeeTaskTypes,
  userCanSeeBoard,
  userCanSeeTask,
  visibleBoardIds,
  visibleClientIds,
  visibleProjectIds,
  visibleStageIds,
  visibleTaskIds,
  seesEveryTask,
  visibleTasks,
  visibleTasksForScans,
  visibleTeamIds,
  visibleUserIds,
} from './visibility.js';

let db: Db;
let drop: () => Promise<void>;

type Role = NonNullable<Actor['role']>;
type BoardName = 'team' | 'members' | 'closed';

const actors = {} as Record<
  | 'admin'
  | 'teamManager'
  | 'teamMember'
  | 'boardMember'
  | 'boardAdmin'
  | 'unrelated'
  | 'guestMember'
  | 'guestBoardAdmin'
  | 'guestInTeam'
  | 'otherAdmin'
  | 'serviceBoth'
  | 'serviceRead'
  | 'serviceWrite'
  | 'serviceRevoked'
  | 'servicePersonalId'
  | 'serviceUnknown'
  | 'otherService'
  | 'system'
  | 'importer'
  | 'rule'
  | 'userWithoutRole',
  Actor
>;
/** Company A's boards and the task on each; `other` is company B's. */
const board = {} as Record<BoardName | 'other', string>;
const task = {} as Record<BoardName | 'other', string>;
const stage = {} as Record<BoardName | 'other', string>;
const client = {} as Record<'own' | 'other', string>;
const project = {} as Record<'own' | 'other', string>;
/** Company A's teams: `product` has three people in it, `empty` nobody. Company B has none. */
const team = {} as Record<'product' | 'empty', string>;

let tokenSeq = 0;

async function addUser(companyId: string, role: Role): Promise<Actor> {
  const id = newId();
  await db.insert(users).values({
    id,
    companyId,
    username: id.toLowerCase(),
    name: `Pessoa ${role}`,
    role,
    profileId: await builtInProfileIdFor(db, companyId, role),
  });
  return { kind: 'user', id, companyId, userId: id, role };
}

async function addServiceToken(
  companyId: string,
  scopes: string[],
  opts: { revoked?: boolean; kind?: 'personal' | 'service'; userId?: string } = {},
): Promise<Actor> {
  const id = newId();
  await db.insert(apiTokens).values({
    id,
    companyId,
    kind: opts.kind ?? 'service',
    userId: opts.userId ?? null,
    name: 'Integração',
    tokenHash: String(++tokenSeq).padStart(64, '0'),
    scopes,
    revokedAt: opts.revoked ? new Date() : null,
  });
  return { kind: 'service', id, companyId, userId: null, role: null };
}

async function addBoard(companyId: string, name: string, teamIds: string[], number: number) {
  const boardId = newId();
  const stageId = newId();
  const taskId = newId();
  await db.insert(boards).values({ id: boardId, companyId, name });
  for (const teamId of teamIds) await db.insert(boardTeams).values({ boardId, teamId, companyId });
  await db
    .insert(boardStages)
    .values({ id: stageId, companyId, boardId, name: 'A fazer', position: 'a0' });
  await db
    .insert(tasks)
    .values({ id: taskId, companyId, number, title: 'Revisão', boardId, stageId, position: 'a0' });
  return { boardId, stageId, taskId };
}

async function addClientAndProject(companyId: string) {
  const clientId = newId();
  const projectId = newId();
  await db.insert(clients).values({ id: clientId, companyId, name: 'Cliente' });
  await db.insert(projects).values({ id: projectId, companyId, clientId, name: 'Projeto' });
  return { clientId, projectId };
}

beforeAll(async () => {
  ({ db, drop } = await createTestDb());

  const a = newId();
  const b = newId();
  await db.insert(companies).values([
    { id: a, name: 'Empresa A', timezone: 'America/Sao_Paulo' },
    { id: b, name: 'Empresa B', timezone: 'America/Sao_Paulo' },
  ]);

  actors.admin = await addUser(a, 'admin');
  actors.teamManager = await addUser(a, 'manager');
  actors.teamMember = await addUser(a, 'member');
  actors.boardMember = await addUser(a, 'member');
  actors.boardAdmin = await addUser(a, 'manager');
  actors.unrelated = await addUser(a, 'member');
  actors.guestMember = await addUser(a, 'guest');
  actors.guestBoardAdmin = await addUser(a, 'guest');
  actors.guestInTeam = await addUser(a, 'guest');
  actors.otherAdmin = await addUser(b, 'admin');

  const teamId = newId();
  const emptyTeamId = newId();
  await db.insert(teams).values([
    { id: teamId, companyId: a, name: 'Produto' },
    // A team nobody is in must not make boards without a team visible to people without a team.
    { id: emptyTeamId, companyId: a, name: 'Vazio' },
  ]);
  Object.assign(team, { product: teamId, empty: emptyTeamId });
  await db.insert(teamMembers).values([
    { teamId, userId: actors.teamManager.id, companyId: a, isManager: true },
    { teamId, userId: actors.teamMember.id, companyId: a },
    { teamId, userId: actors.guestInTeam.id, companyId: a },
  ]);

  const teamBoard = await addBoard(a, 'Do time', [teamId], 1);
  const membersBoard = await addBoard(a, 'Por convite', [], 2);
  const closedBoard = await addBoard(a, 'Sem ninguém', [], 3);
  const otherBoard = await addBoard(b, 'Da outra empresa', [], 1);
  Object.assign(board, {
    team: teamBoard.boardId,
    members: membersBoard.boardId,
    closed: closedBoard.boardId,
    other: otherBoard.boardId,
  });
  Object.assign(stage, {
    team: teamBoard.stageId,
    members: membersBoard.stageId,
    closed: closedBoard.stageId,
    other: otherBoard.stageId,
  });
  Object.assign(task, {
    team: teamBoard.taskId,
    members: membersBoard.taskId,
    closed: closedBoard.taskId,
    other: otherBoard.taskId,
  });

  await db.insert(boardMembers).values([
    { boardId: board.members, userId: actors.boardMember.id, companyId: a },
    { boardId: board.members, userId: actors.boardAdmin.id, companyId: a, isAdmin: true },
    { boardId: board.members, userId: actors.guestMember.id, companyId: a },
    { boardId: board.members, userId: actors.guestBoardAdmin.id, companyId: a, isAdmin: true },
  ]);

  const own = await addClientAndProject(a);
  const other = await addClientAndProject(b);
  Object.assign(client, { own: own.clientId, other: other.clientId });
  Object.assign(project, { own: own.projectId, other: other.projectId });

  actors.serviceBoth = await addServiceToken(a, ['read:all', 'write:all']);
  actors.serviceRead = await addServiceToken(a, ['read:all']);
  actors.serviceWrite = await addServiceToken(a, ['write:all']);
  actors.serviceRevoked = await addServiceToken(a, ['read:all', 'write:all'], { revoked: true });
  // A personal token is never a service actor, whatever its scopes.
  actors.servicePersonalId = await addServiceToken(a, ['read:all', 'write:all'], {
    kind: 'personal',
    userId: actors.unrelated.id,
  });
  actors.serviceUnknown = { kind: 'service', id: newId(), companyId: a, userId: null, role: null };
  actors.otherService = await addServiceToken(b, ['read:all', 'write:all']);

  actors.system = { kind: 'system', id: 'system', companyId: a, userId: null, role: null };
  actors.importer = { kind: 'importer', id: 'importer', companyId: a, userId: null, role: null };
  actors.rule = { kind: 'rule', id: newId(), companyId: a, userId: null, role: null };
  actors.userWithoutRole = { ...actors.admin, role: null };
});

afterAll(async () => {
  await drop();
});

type ActorName = keyof typeof actors;

const ALL: BoardName[] = ['team', 'members', 'closed'];

/** Which of company A's boards (and the tasks on them) each actor sees. Company B's: see below. */
const sees: Record<ActorName, BoardName[]> = {
  admin: ALL,
  teamManager: ['team'],
  teamMember: ['team'],
  boardMember: ['members'],
  boardAdmin: ['members'],
  unrelated: [],
  guestMember: ['members'],
  guestBoardAdmin: ['members'],
  guestInTeam: [],
  otherAdmin: [],
  serviceBoth: ALL,
  serviceRead: ALL,
  serviceWrite: [],
  serviceRevoked: [],
  servicePersonalId: [],
  serviceUnknown: [],
  otherService: [],
  system: ALL,
  importer: ALL,
  rule: ALL,
  userWithoutRole: [],
};

/** Which of company A's boards each actor may administer. */
const admins: Record<ActorName, BoardName[]> = {
  admin: ALL,
  teamManager: [],
  teamMember: [],
  boardMember: [],
  boardAdmin: ['members'],
  unrelated: [],
  guestMember: [],
  guestBoardAdmin: [],
  guestInTeam: [],
  otherAdmin: [],
  serviceBoth: ALL,
  serviceRead: [],
  serviceWrite: [],
  serviceRevoked: [],
  servicePersonalId: [],
  serviceUnknown: [],
  otherService: [],
  system: ALL,
  importer: ALL,
  rule: ALL,
  userWithoutRole: [],
};

/** Who sees company A's clients and projects. */
const seesClients: Record<ActorName, boolean> = {
  admin: true,
  teamManager: true,
  teamMember: true,
  boardMember: true,
  boardAdmin: true,
  unrelated: true,
  guestMember: false,
  guestBoardAdmin: false,
  guestInTeam: false,
  otherAdmin: false,
  serviceBoth: true,
  serviceRead: true,
  serviceWrite: false,
  serviceRevoked: false,
  servicePersonalId: false,
  serviceUnknown: false,
  otherService: false,
  system: true,
  importer: true,
  rule: true,
  userWithoutRole: false,
};

const actorNames = Object.keys(sees) as ActorName[];
const cases = actorNames.flatMap((who) => ALL.map((which) => ({ who, which })));

describe('board and task visibility', () => {
  test.each(cases)('$who / $which board', async ({ who, which }) => {
    expect(await canSeeBoard(db, actors[who], board[which])).toBe(sees[who].includes(which));
  });

  test.each(cases)('$who / task on the $which board', async ({ who, which }) => {
    expect(await canSeeTask(db, actors[who], task[which])).toBe(sees[who].includes(which));
  });

  test.each(cases)('$who / stage of the $which board', async ({ who, which }) => {
    const visible = sees[who].includes(which);
    expect(await canSee('stage', db, actors[who], stage[which])).toBe(visible);
    const rows = await db
      .select({ id: boardStages.id })
      .from(boardStages)
      .where(inArray(boardStages.id, visibleStageIds(db, actors[who])));
    expect(rows.map((r) => r.id).includes(stage[which])).toBe(visible);
  });

  test('a stage of another company, or an unknown one, is not visible', async () => {
    expect(await canSee('stage', db, actors.admin, stage.other)).toBe(false);
    expect(await canSee('stage', db, actors.otherAdmin, stage.other)).toBe(true);
    expect(await canSee('stage', db, actors.admin, newId())).toBe(false);
    await expect(assertCanSee('stage', db, actors.unrelated, stage.team)).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
  });

  test.each(cases)('$who / administer the $which board', async ({ who, which }) => {
    expect(await canAdminBoard(db, actors[who], board[which])).toBe(admins[who].includes(which));
  });

  test.each(actorNames)('%s: visibleBoardIds and visibleTaskIds scope a query', async (who) => {
    const actor = actors[who];
    const boardRows = await db
      .select({ id: boards.id })
      .from(boards)
      .where(inArray(boards.id, visibleBoardIds(db, actor)))
      .orderBy(asc(boards.id));
    const taskRows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(inArray(tasks.id, visibleTaskIds(db, actor)))
      .orderBy(asc(tasks.id));

    const inOwnCompany = who === 'otherAdmin' || who === 'otherService' ? ['other' as const] : [];
    const expected = [...sees[who], ...inOwnCompany];
    expect(boardRows.map((r) => r.id)).toEqual(expected.map((b) => board[b]).sort());
    expect(taskRows.map((r) => r.id)).toEqual(expected.map((b) => task[b]).sort());
  });

  test('unknown ids are not visible, even to an admin', async () => {
    expect(await canSeeBoard(db, actors.admin, newId())).toBe(false);
    expect(await canSeeTask(db, actors.admin, newId())).toBe(false);
    expect(await canAdminBoard(db, actors.admin, newId())).toBe(false);
  });
});

describe('administrators', () => {
  // visibleTasks says "every task of the company" for them in so many words, so PostgreSQL plans
  // the company-wide screens for every task (the scale report, the company-wide screens). It must
  // still be exactly the tasks they see by the board rules.
  test('an administrator sees every task of its company, and none of another', async () => {
    const ofCompany = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.companyId, actors.admin.companyId))
      .orderBy(asc(tasks.id));
    const visible = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(visibleTasks(db, actors.admin))
      .orderBy(asc(tasks.id));
    expect(visible).toEqual(ofCompany);
    expect(visible.map((row) => row.id)).not.toContain(task.other);
  });

  test('only a person who administers the company sees every task', () => {
    expect(seesEveryTask(actors.admin)).toBe(true);
    for (const who of [
      'teamManager',
      'teamMember',
      'guestMember',
      'serviceBoth',
      'system',
    ] as const)
      expect(seesEveryTask(actors[who])).toBe(false);
  });
});

describe('another company', () => {
  // Everyone from company A, including its admin, service tokens and internal actors.
  const outsiders = actorNames.filter((who) => who !== 'otherAdmin' && who !== 'otherService');

  test.each(outsiders)('%s sees nothing of company B', async (who) => {
    const actor = actors[who];
    expect(await canSeeBoard(db, actor, board.other)).toBe(false);
    expect(await canSeeTask(db, actor, task.other)).toBe(false);
    expect(await canAdminBoard(db, actor, board.other)).toBe(false);
    for (const kind of ['board', 'task', 'client', 'project'] as const) {
      const id = { board, task, client, project }[kind].other;
      await expect(assertCanSee(kind, db, actor, id)).rejects.toMatchObject({ code: 'not_found' });
    }
  });

  test.each(['otherAdmin', 'otherService'] as const)('%s sees its own company', async (who) => {
    const actor = actors[who];
    expect(await canSeeBoard(db, actor, board.other)).toBe(true);
    expect(await canSeeTask(db, actor, task.other)).toBe(true);
    expect(await canAdminBoard(db, actor, board.other)).toBe(true);
    await assertCanSee('client', db, actor, client.other);
    await assertCanSee('project', db, actor, project.other);
  });

  test('a membership row pointing at another company gives nothing', async () => {
    // Cannot happen through commands; the scope must hold even if such a row exists.
    const intruder = await addUser(actors.admin.companyId, 'member');
    await db.insert(boardMembers).values({
      boardId: board.other,
      userId: intruder.id,
      companyId: actors.otherAdmin.companyId,
      isAdmin: true,
    });
    expect(await canSeeBoard(db, intruder, board.other)).toBe(false);
    expect(await canSeeTask(db, intruder, task.other)).toBe(false);
    expect(await canAdminBoard(db, intruder, board.other)).toBe(false);
  });
});

describe('clients and projects', () => {
  test.each(actorNames)('%s', async (who) => {
    const actor = actors[who];
    const expected = seesClients[who];
    const ownCompany = who === 'otherAdmin' || who === 'otherService';

    expect(await canSeeClientsAndProjects(db, actor)).toBe(expected || ownCompany);

    const clientRows = await db
      .select({ id: clients.id })
      .from(clients)
      .where(inArray(clients.id, visibleClientIds(db, actor)));
    const projectRows = await db
      .select({ id: projects.id })
      .from(projects)
      .where(inArray(projects.id, visibleProjectIds(db, actor)));
    const which = ownCompany ? 'other' : 'own';
    expect(clientRows.map((r) => r.id)).toEqual(expected || ownCompany ? [client[which]] : []);
    expect(projectRows.map((r) => r.id)).toEqual(expected || ownCompany ? [project[which]] : []);

    if (expected) {
      await expect(assertCanSee('client', db, actor, client.own)).resolves.toBeUndefined();
      await expect(assertCanSee('project', db, actor, project.own)).resolves.toBeUndefined();
    } else {
      await expect(assertCanSee('client', db, actor, client.own)).rejects.toThrow(AppError);
      await expect(assertCanSee('project', db, actor, project.own)).rejects.toThrow(AppError);
    }
  });
});

describe('users and teams', () => {
  const guests: ActorName[] = ['guestMember', 'guestBoardAdmin', 'guestInTeam'];
  const companyAUsers: ActorName[] = [
    'admin',
    'teamManager',
    'teamMember',
    'boardMember',
    'boardAdmin',
    'unrelated',
    'guestMember',
    'guestBoardAdmin',
    'guestInTeam',
  ];

  test.each(actorNames)('%s', async (who) => {
    const actor = actors[who];
    const ownCompany = who === 'otherAdmin' || who === 'otherService';
    const isGuest = guests.includes(who);

    // Everybody of the company for whoever sees clients and projects; a guest only itself.
    // (An earlier test adds one more member to company A, so the company is read here.)
    const everybody = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.companyId, actors.admin.companyId));
    const everybodyIds = everybody.map((r) => r.id);
    expect(everybodyIds).toEqual(
      expect.arrayContaining(companyAUsers.map((name) => actors[name].id)),
    );
    expect(everybodyIds).not.toContain(actors.otherAdmin.id);
    const expectedUsers = seesClients[who]
      ? everybodyIds
      : isGuest
        ? [actor.id]
        : ownCompany
          ? [actors.otherAdmin.id]
          : [];
    // Every team of the company; a guest only the teams it is in.
    const expectedTeams = seesClients[who]
      ? [team.product, team.empty]
      : who === 'guestInTeam'
        ? [team.product]
        : [];

    const userRows = await db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, visibleUserIds(db, actor)));
    const teamRows = await db
      .select({ id: teams.id })
      .from(teams)
      .where(inArray(teams.id, visibleTeamIds(db, actor)));
    expect(userRows.map((r) => r.id).sort()).toEqual([...expectedUsers].sort());
    expect(teamRows.map((r) => r.id).sort()).toEqual([...expectedTeams].sort());

    expect(await canSee('user', db, actor, actors.unrelated.id)).toBe(seesClients[who]);
    expect(await canSee('team', db, actor, team.empty)).toBe(seesClients[who]);
    // Company B's admin is never visible from company A, and the other way round.
    expect(await canSee('user', db, actor, actors.otherAdmin.id)).toBe(ownCompany);
  });

  test('a hidden user or team is not_found 404', async () => {
    await expect(
      assertCanSee('user', db, actors.guestMember, actors.admin.id),
    ).rejects.toMatchObject({ code: 'not_found', status: 404 });
    await expect(assertCanSee('team', db, actors.otherAdmin, team.product)).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
    await expect(
      assertCanSee('team', db, actors.guestInTeam, team.product),
    ).resolves.toBeUndefined();
  });
});

describe('assertCanSee', () => {
  test('resolves for something visible', async () => {
    await expect(assertCanSee('board', db, actors.teamMember, board.team)).resolves.toBeUndefined();
    await expect(assertCanSee('task', db, actors.guestMember, task.members)).resolves.toBe(
      undefined,
    );
  });

  test('an invisible task is not_found 404, never forbidden', async () => {
    const error = await assertCanSee('task', db, actors.unrelated, task.team).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'not_found', status: 404 });
  });

  test('an invisible row and a missing row give the same error', async () => {
    const hidden = {
      board: board.closed,
      task: task.closed,
      client: client.own,
      project: project.own,
    };
    for (const kind of ['board', 'task', 'client', 'project'] as const) {
      const hiddenId = hidden[kind];
      const errors = await Promise.all(
        [hiddenId, newId()].map((id) =>
          assertCanSee(kind, db, actors.guestInTeam, id).then(
            () => null,
            (e: unknown) => e,
          ),
        ),
      );
      expect(errors[0]).toBeInstanceOf(AppError);
      expect(errors[0]).toMatchObject({ code: 'not_found', status: 404 });
      expect({ ...(errors[0] as AppError) }).toEqual({ ...(errors[1] as AppError) });
      expect((errors[0] as AppError).message).toBe((errors[1] as AppError).message);
    }
  });

  test('works inside a transaction', async () => {
    await db.transaction(async (tx) => {
      expect(await canSeeBoard(tx, actors.teamMember, board.team)).toBe(true);
      await expect(assertCanSee('task', tx, actors.unrelated, task.team)).rejects.toMatchObject({
        code: 'not_found',
      });
    });
  });
});

describe('deleted tasks', () => {
  test('a deleted task is visible to nobody; its board stays visible', async () => {
    const a = actors.admin.companyId;
    const deletedId = newId();
    await db.insert(tasks).values({
      id: deletedId,
      companyId: a,
      number: 90,
      title: 'Apagada',
      boardId: board.team,
      stageId: stage.team,
      position: 'b0',
    });
    await db.delete(tasks).where(eq(tasks.id, deletedId));
    for (const who of actorNames) {
      const actor = actors[who];
      expect([who, await canSeeTask(db, actor, deletedId)]).toEqual([who, false]);
      const rows = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(inArray(tasks.id, visibleTaskIds(db, actor)));
      expect(rows.map((r) => r.id)).not.toContain(deletedId);
    }
    expect(await canSeeBoard(db, actors.admin, board.team)).toBe(true);
    await expect(assertCanSee('task', db, actors.admin, deletedId)).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
  });
});

describe('chain follow-ups', () => {
  test('visible exactly when the main task is; a deleted main task takes its chain', async () => {
    const a = actors.admin.companyId;
    const typeId = newId();
    const newTypeId = newId();
    await db.insert(taskTypes).values([
      { id: typeId, companyId: a, name: 'Revisão', isChainable: true },
      { id: newTypeId, companyId: a, name: 'Teste', isChainable: true },
    ]);
    const mainId = newId();
    const followupTaskId = newId();
    const pendingId = newId();
    const doneId = newId();
    await db.insert(tasks).values([
      {
        id: mainId,
        companyId: a,
        number: 91,
        title: 'Principal',
        boardId: board.team,
        stageId: stage.team,
        position: 'c0',
      },
      {
        id: followupTaskId,
        companyId: a,
        number: 92,
        title: '[REVISÃO] 91 - Principal',
        boardId: board.team,
        stageId: stage.team,
        position: 'c1',
        mainTaskId: mainId,
      },
    ]);
    await db.insert(taskFollowups).values([
      {
        id: doneId,
        companyId: a,
        taskId: mainId,
        position: 0,
        typeId,
        createdTaskId: followupTaskId,
      },
      { id: pendingId, companyId: a, taskId: mainId, position: 1, typeId: newTypeId },
    ]);
    for (const who of actorNames) {
      const actor = actors[who];
      const seesMain = await canSeeTask(db, actor, mainId);
      expect([who, await canSee('followup', db, actor, pendingId)]).toEqual([who, seesMain]);
      expect([who, await canSee('followup', db, actor, doneId)]).toEqual([who, seesMain]);
    }

    await db.delete(tasks).where(eq(tasks.id, mainId));
    for (const who of actorNames) {
      expect([who, await canSee('followup', db, actors[who], pendingId)]).toEqual([who, false]);
    }
  });
});

describe('comments', () => {
  test('visible exactly when their task is', async () => {
    const a = actors.admin.companyId;
    const author = actors.admin.id;
    const ids = { team: newId(), closed: newId() };
    await db.insert(taskComments).values([
      { id: ids.team, companyId: a, taskId: task.team, authorId: author, body: 'a', mentions: [] },
      {
        id: ids.closed,
        companyId: a,
        taskId: task.closed,
        authorId: author,
        body: 'b',
        mentions: [],
      },
    ]);
    for (const who of actorNames) {
      const actor = actors[who];
      for (const which of ['team', 'closed'] as const) {
        expect([who, which, await canSee('comment', db, actor, ids[which])]).toEqual([
          who,
          which,
          await canSeeTask(db, actor, task[which]),
        ]);
      }
    }
  });
});

describe('attachments', () => {
  test('visible exactly when their task is, on a comment or not', async () => {
    const a = actors.admin.companyId;
    const by = actors.admin.id;
    const liveComment = newId();
    await db
      .insert(taskComments)
      .values([
        { id: liveComment, companyId: a, taskId: task.team, authorId: by, body: 'a', mentions: [] },
      ]);
    const file = (taskId: string, extra: Partial<typeof attachments.$inferInsert> = {}) => ({
      id: newId(),
      companyId: a,
      taskId,
      fileKey: newId(),
      fileName: 'a.txt',
      contentType: 'text/plain',
      sizeBytes: 1,
      uploadedBy: by,
      ...extra,
    });
    const ids = {
      team: file(task.team),
      closed: file(task.closed),
      onComment: file(task.team, { commentId: liveComment }),
    };
    await db.insert(attachments).values(Object.values(ids));
    for (const who of actorNames) {
      const actor = actors[who];
      for (const which of ['team', 'closed', 'onComment'] as const) {
        const taskId = which === 'closed' ? task.closed : task.team;
        expect([who, which, await canSee('attachment', db, actor, ids[which].id)]).toEqual([
          who,
          which,
          await canSeeTask(db, actor, taskId),
        ]);
      }
    }
  });
});

describe('notifications', () => {
  test('only their recipient sees them, and only while the recipient sees the task', async () => {
    const a = actors.admin.companyId;
    const notice = (userId: string, taskId: string) => ({
      id: newId(),
      companyId: a,
      userId,
      kind: 'assigned' as const,
      taskId,
      eventId: newId(),
      data: {},
      createdAt: new Date(),
    });
    const recipient = actors.teamMember;
    const ids = {
      team: notice(recipient.id, task.team),
      closed: notice(recipient.id, task.closed),
      forAdmin: notice(actors.admin.id, task.team),
    };
    await db.insert(notifications).values(Object.values(ids));

    for (const which of ['team', 'closed'] as const) {
      expect([which, await canSee('notification', db, recipient, ids[which].id)]).toEqual([
        which,
        await canSeeTask(db, recipient, task[which]),
      ]);
    }
    expect(await canSee('notification', db, recipient, ids.forAdmin.id)).toBe(false);
    // Not even an admin or our own code sees someone else's notifications.
    for (const who of ['admin', 'system', 'serviceBoth'] as const) {
      expect([who, await canSee('notification', db, actors[who], ids.team.id)]).toEqual([
        who,
        false,
      ]);
    }
    expect(await canSee('notification', db, actors.admin, ids.forAdmin.id)).toBe(true);
  });
});

describe('userCanSeeTask', () => {
  test('the same answer as the person asking about the task themself', async () => {
    const a = actors.admin.companyId;
    for (const who of ['admin', 'teamMember', 'boardMember', 'unrelated', 'guestMember'] as const) {
      for (const which of ALL) {
        expect([who, which, await userCanSeeTask(db, a, actors[who].id, task[which])]).toEqual([
          who,
          which,
          await canSeeTask(db, actors[who], task[which]),
        ]);
      }
    }
    expect(await userCanSeeTask(db, a, actors.otherAdmin.id, task.team)).toBe(false);
    expect(await userCanSeeTask(db, a, newId(), task.team)).toBe(false);
  });
});

describe('userCanSeeBoard', () => {
  /** The people of company A (user actors with a role), for assigning them to tasks. */
  const people: ActorName[] = [
    'admin',
    'teamManager',
    'teamMember',
    'boardMember',
    'boardAdmin',
    'unrelated',
    'guestMember',
    'guestBoardAdmin',
    'guestInTeam',
  ];

  test.each(people.flatMap((who) => ALL.map((which) => ({ who, which }))))(
    '$who on the $which board, as anyone of the company asks',
    async ({ who, which }) => {
      const asker = actors.system;
      expect(await userCanSeeBoard(db, asker.companyId, actors[who].id, board[which])).toBe(
        sees[who].includes(which),
      );
    },
  );

  test('a user of another company, or an unknown user, sees no board of this one', async () => {
    const a = actors.admin.companyId;
    expect(await userCanSeeBoard(db, a, actors.otherAdmin.id, board.team)).toBe(false);
    expect(await userCanSeeBoard(db, a, newId(), board.team)).toBe(false);
    expect(
      await userCanSeeBoard(db, actors.otherAdmin.companyId, actors.admin.id, board.other),
    ).toBe(false);
  });
});

describe('activePeopleWhoSeeBoard', () => {
  const people: ActorName[] = [
    'admin',
    'teamManager',
    'teamMember',
    'boardMember',
    'boardAdmin',
    'unrelated',
    'guestMember',
    'guestBoardAdmin',
    'guestInTeam',
  ];

  test.each(ALL)(
    'the people of the $0 board are exactly those userCanSeeBoard says see it',
    async (which) => {
      const company = actors.admin.companyId;
      const listed = await activePeopleWhoSeeBoard(db, company, board[which]);
      const expected: string[] = [];
      for (const who of people) {
        if (await userCanSeeBoard(db, company, actors[who].id, board[which])) {
          expected.push(actors[who].id);
        }
      }
      expect([...listed].sort()).toEqual([...expected].sort());
    },
  );

  test('an admin who is not on its people list and a member of its team are both listed', async () => {
    const listed = await activePeopleWhoSeeBoard(db, actors.admin.companyId, board.team);

    expect(listed).toContain(actors.admin.id);
    expect(listed).toContain(actors.teamMember.id);
    expect(listed).not.toContain(actors.unrelated.id);
  });

  test('someone deactivated is not listed, and another company has nobody', async () => {
    const company = actors.admin.companyId;
    const leaver = await addUser(company, 'admin');
    await db.update(users).set({ isActive: false }).where(eq(users.id, leaver.id));

    expect(await activePeopleWhoSeeBoard(db, company, board.team)).not.toContain(leaver.id);
    expect(await activePeopleWhoSeeBoard(db, actors.otherAdmin.companyId, board.team)).toEqual([]);
  });

  test('a stored admin role on a profile that is not Administrador gives no board', async () => {
    const company = actors.admin.companyId;
    const formerAdmin = await addUser(company, 'member');
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, formerAdmin.id));

    expect(await activePeopleWhoSeeBoard(db, company, board.closed)).not.toContain(formerAdmin.id);
    expect(await userCanSeeBoard(db, company, formerAdmin.id, board.closed)).toBe(false);
  });
});

describe('boards open to no team, one team or several teams', () => {
  const company = () => actors.admin.companyId;
  const people = {} as Record<'web' | 'mobile' | 'both' | 'neither' | 'webGuest', Actor>;
  const boardOf = {} as Record<'none' | 'web' | 'webAndMobile', string>;

  beforeAll(async () => {
    const web = newId();
    const mobile = newId();
    await db.insert(teams).values([
      { id: web, companyId: company(), name: 'Desenvolvimento Web' },
      { id: mobile, companyId: company(), name: 'Desenvolvimento Mobile' },
    ]);
    people.web = await addUser(company(), 'member');
    people.mobile = await addUser(company(), 'manager');
    people.both = await addUser(company(), 'member');
    people.neither = await addUser(company(), 'member');
    people.webGuest = await addUser(company(), 'guest');
    await db.insert(teamMembers).values([
      { teamId: web, userId: people.web.id, companyId: company() },
      { teamId: mobile, userId: people.mobile.id, companyId: company() },
      { teamId: web, userId: people.both.id, companyId: company() },
      { teamId: mobile, userId: people.both.id, companyId: company() },
      { teamId: web, userId: people.webGuest.id, companyId: company() },
    ]);
    boardOf.none = (await addBoard(company(), 'Sprint 150', [], 150)).boardId;
    boardOf.web = (await addBoard(company(), 'Sprint 151', [web], 151)).boardId;
    boardOf.webAndMobile = (await addBoard(company(), 'Sprint 152', [web, mobile], 152)).boardId;
  });

  const cases = [
    { who: 'web', sees: ['web', 'webAndMobile'] },
    { who: 'mobile', sees: ['webAndMobile'] },
    { who: 'both', sees: ['web', 'webAndMobile'] },
    { who: 'neither', sees: [] },
    // A guest sees only the boards it is on, whatever its teams (as with one team).
    { who: 'webGuest', sees: [] },
  ] as const;

  test.each(cases)('$who sees the boards of its teams: $sees', async ({ who, sees }) => {
    const visible = await db
      .select({ id: boards.id })
      .from(boards)
      .where(inArray(boards.id, visibleBoardIds(db, people[who])));
    const seen = (['none', 'web', 'webAndMobile'] as const).filter((which) =>
      visible.some((row) => row.id === boardOf[which]),
    );
    expect(seen).toEqual(sees);
    for (const which of ['none', 'web', 'webAndMobile'] as const) {
      expect(await canSeeBoard(db, people[who], boardOf[which])).toBe(
        (sees as readonly string[]).includes(which),
      );
    }
  });

  test('a board open to no team is seen only by the admins', async () => {
    expect(await canSeeBoard(db, actors.admin, boardOf.none)).toBe(true);
    expect(await canSeeBoard(db, actors.teamMember, boardOf.none)).toBe(false);
  });

  test('a board_teams row pointing at another company gives nothing', async () => {
    const other = actors.otherAdmin.companyId;
    const foreignTeam = newId();
    await db.insert(teams).values({ id: foreignTeam, companyId: other, name: 'Alheia' });
    await db
      .insert(teamMembers)
      .values({ teamId: foreignTeam, userId: actors.otherAdmin.id, companyId: other });
    const foreignMember = await addUser(other, 'member');
    await db
      .insert(teamMembers)
      .values({ teamId: foreignTeam, userId: foreignMember.id, companyId: other });
    await db
      .insert(boardTeams)
      .values({ boardId: boardOf.none, teamId: foreignTeam, companyId: other });

    expect(await canSeeBoard(db, foreignMember, boardOf.none)).toBe(false);

    await db.delete(boardTeams).where(eq(boardTeams.teamId, foreignTeam));
  });
});

describe('followers: a task followed on a board the person cannot see', () => {
  const company = () => actors.admin.companyId;
  const onHidden = {} as { boardId: string; stageId: string; taskId: string };
  let sameBoardTask = '';
  const comment = newId();

  beforeAll(async () => {
    Object.assign(onHidden, await addBoard(company(), 'Sprint 160', [], 160));
    // A second task on the same hidden board, which nobody here follows.
    sameBoardTask = newId();
    await db.insert(tasks).values({
      id: sameBoardTask,
      companyId: company(),
      number: 161,
      title: 'Outra do mesmo quadro',
      boardId: onHidden.boardId,
      stageId: onHidden.stageId,
      position: 'a1',
    });
    await db.insert(taskComments).values({
      id: comment,
      companyId: company(),
      taskId: onHidden.taskId,
      authorId: actors.admin.id,
      body: 'Olha isso',
      mentions: [],
    });
    await db.insert(taskFollowers).values([
      { taskId: onHidden.taskId, userId: actors.unrelated.id },
      { taskId: onHidden.taskId, userId: actors.guestInTeam.id },
    ]);
  });

  test.each(['unrelated', 'guestInTeam'] as const)(
    '%s sees the task and its comments, never its board, its stage or its other tasks',
    async (who) => {
      const actor = actors[who];
      expect(await canSeeTask(db, actor, onHidden.taskId)).toBe(true);
      expect(await canSee('comment', db, actor, comment)).toBe(true);
      expect(await canSeeBoard(db, actor, onHidden.boardId)).toBe(false);
      expect(await canSee('stage', db, actor, onHidden.stageId)).toBe(false);
      expect(await canSeeBoardOfTask(db, actor, onHidden.taskId)).toBe(false);
      expect(await canSeeTask(db, actor, sameBoardTask)).toBe(false);
      expect(await canAdminBoard(db, actor, onHidden.boardId)).toBe(false);
    },
  );

  test('visibleTaskIds lists the followed task among the others the person sees', async () => {
    const rows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(inArray(tasks.id, visibleTaskIds(db, actors.unrelated)));
    expect(rows.map((row) => row.id)).toEqual([onHidden.taskId]);
  });

  test('a person who only follows a task sees that task alone', async () => {
    const rows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(visibleTasks(db, actors.unrelated));
    expect(rows.map((row) => row.id)).toEqual([onHidden.taskId]);
  });

  test('someone who sees the board sees the board of the task too', async () => {
    expect(await canSeeBoardOfTask(db, actors.admin, onHidden.taskId)).toBe(true);
    expect(await canSeeBoardOfTask(db, actors.teamMember, task.team)).toBe(true);
    expect(await canSeeBoardOfTask(db, actors.unrelated, task.team)).toBe(false);
  });

  test('userCanSeeTask answers the same for a follower', async () => {
    expect(await userCanSeeTask(db, company(), actors.unrelated.id, onHidden.taskId)).toBe(true);
  });

  test.each(actorNames)(
    '%s: visibleTasksForScans names the very tasks visibleTasks names',
    async (who) => {
      const idsWhere = async (condition: SQL) => {
        const rows = await db
          .select({ id: tasks.id })
          .from(tasks)
          .where(condition)
          .orderBy(asc(tasks.id));
        return rows.map((row) => row.id);
      };

      const scanned = await idsWhere(visibleTasksForScans(db, actors[who]));

      expect(scanned).toEqual(await idsWhere(visibleTasks(db, actors[who])));
    },
  );

  test('a follower of another company sees nothing of this one', async () => {
    await db
      .insert(taskFollowers)
      .values({ taskId: onHidden.taskId, userId: actors.otherAdmin.id });
    expect(await canSeeTask(db, actors.otherAdmin, onHidden.taskId)).toBe(false);
    await db.delete(taskFollowers).where(eq(taskFollowers.userId, actors.otherAdmin.id));
  });

  test('once they stop following, the task is hidden again', async () => {
    const someone = await addUser(company(), 'member');
    await db.insert(taskFollowers).values({ taskId: onHidden.taskId, userId: someone.id });
    expect(await canSeeTask(db, someone, onHidden.taskId)).toBe(true);
    await db.delete(taskFollowers).where(eq(taskFollowers.userId, someone.id));
    expect(await canSeeTask(db, someone, onHidden.taskId)).toBe(false);
  });
});

describe('followers allowed to edit (Seguidores › pode editar)', () => {
  const company = () => actors.admin.companyId;
  const onHidden = {} as { boardId: string; stageId: string; taskId: string };
  const people = {} as Record<
    'creator' | 'granted' | 'follower' | 'hiddenBoardAdmin' | 'other',
    Actor
  >;

  beforeAll(async () => {
    Object.assign(onHidden, await addBoard(company(), 'Sprint 170', [], 170));
    people.creator = await addUser(company(), 'member');
    people.granted = await addUser(company(), 'member');
    people.follower = await addUser(company(), 'member');
    people.hiddenBoardAdmin = await addUser(company(), 'manager');
    people.other = await addUser(company(), 'member');
    await db
      .update(tasks)
      .set({ createdBy: people.creator.id })
      .where(eq(tasks.id, onHidden.taskId));
    await db.insert(boardMembers).values([
      // The creator is on the board, not one of its admins: being the creator is what counts.
      { boardId: onHidden.boardId, userId: people.creator.id, companyId: company() },
      {
        boardId: onHidden.boardId,
        userId: people.hiddenBoardAdmin.id,
        companyId: company(),
        isAdmin: true,
      },
    ]);
    await db.insert(taskFollowers).values([
      { taskId: onHidden.taskId, userId: people.granted.id, canEdit: true },
      { taskId: onHidden.taskId, userId: people.follower.id },
    ]);
  });

  // Who may edit the task: whoever sees its board, and a follower given "pode editar".
  test.each([
    ['granted', true],
    ['follower', false],
    ['hiddenBoardAdmin', true],
    ['other', false],
  ] as const)('canEditTask for %s is %s', async (who, expected) => {
    expect(await canEditTask(db, people[who], onHidden.taskId)).toBe(expected);
  });

  test('a company admin may edit any task of the company; another company may not', async () => {
    expect(await canEditTask(db, actors.admin, onHidden.taskId)).toBe(true);
    expect(await canEditTask(db, actors.otherAdmin, onHidden.taskId)).toBe(false);
  });

  test('the grant lets a follower edit the task, never open its board', async () => {
    expect(await canSeeBoard(db, people.granted, onHidden.boardId)).toBe(false);
    expect(await canSeeBoardOfTask(db, people.granted, onHidden.taskId)).toBe(false);
  });

  test('a grant left on someone who no longer follows is gone with the follow', async () => {
    await db.delete(taskFollowers).where(eq(taskFollowers.userId, people.granted.id));
    expect(await canEditTask(db, people.granted, onHidden.taskId)).toBe(false);
    await db
      .insert(taskFollowers)
      .values({ taskId: onHidden.taskId, userId: people.granted.id, canEdit: true });
  });

  // Who may give or take the grant: the task's creator, its board's admins, company admins.
  test.each([
    ['creator', true],
    ['hiddenBoardAdmin', true],
    ['granted', false],
    ['follower', false],
    ['other', false],
  ] as const)('canGrantTaskEdit for %s is %s', async (who, expected) => {
    expect(await canGrantTaskEdit(db, people[who], onHidden.taskId)).toBe(expected);
  });

  test('company admins may grant; other companies and service tokens may not', async () => {
    expect(await canGrantTaskEdit(db, actors.admin, onHidden.taskId)).toBe(true);
    expect(await canGrantTaskEdit(db, actors.otherAdmin, onHidden.taskId)).toBe(false);
  });
});

describe('task types', () => {
  const seeTypes: ActorName[] = [
    'admin',
    'teamManager',
    'teamMember',
    'boardMember',
    'boardAdmin',
    'unrelated',
    'guestMember',
    'guestBoardAdmin',
    'guestInTeam',
    'otherAdmin',
    'serviceBoth',
    'serviceRead',
    'otherService',
    'system',
    'importer',
    'rule',
  ];
  test.each(actorNames)('%s: may list its company task types', async (who) => {
    expect(await canSeeTaskTypes(db, actors[who])).toBe(seeTypes.includes(who));
  });
  test.each(actorNames)('%s: may list its company tags, as for task types', async (who) => {
    expect(await canSeeTags(db, actors[who])).toBe(seeTypes.includes(who));
  });
  test.each(actorNames)(
    '%s: may list its company justification reasons, as for task types',
    async (who) => {
      expect(await canSeeJustificationReasons(db, actors[who])).toBe(seeTypes.includes(who));
    },
  );
  // Nobody here has the switch but administrators; with it, routes/justification-reasons.test.ts.
  const keepTheList: ActorName[] = [
    'admin',
    'otherAdmin',
    'serviceBoth',
    'otherService',
    'system',
    'importer',
    'rule',
  ];
  test.each(actorNames)(
    '%s: may list its archived justification reasons only when it keeps the list',
    async (who) => {
      expect(await canSeeArchivedJustificationReasons(db, actors[who])).toBe(
        keepTheList.includes(who),
      );
    },
  );
});

describe('many actors at once (the live relay asks for everyone connected)', () => {
  const company = () => actors.admin.companyId;
  const extra = {} as Record<
    'follower' | 'guestFollower' | 'bot' | 'demotedAdmin' | 'formerAdmin',
    Actor
  >;
  const followed = {} as { boardId: string; taskId: string };

  beforeAll(async () => {
    Object.assign(followed, await addBoard(company(), 'Sprint 180', [], 180));
    extra.follower = await addUser(company(), 'member');
    extra.guestFollower = await addUser(company(), 'guest');
    await db.insert(taskFollowers).values([
      { taskId: followed.taskId, userId: extra.follower.id },
      { taskId: followed.taskId, userId: extra.guestFollower.id },
    ]);
    // Integration bots are people with normal visibility (CLAUDE.md, Integrations).
    extra.bot = await addUser(company(), 'member');
    await db.update(users).set({ isBot: true }).where(eq(users.id, extra.bot.id));
    await db
      .insert(boardMembers)
      .values({ boardId: board.members, userId: extra.bot.id, companyId: company() });
    // Being an administrator is read from the profile, as for one actor, whatever the open socket
    // says: an administrator whose socket says member, and a person moved off Administrador whose
    // socket still says admin (hardening 2026-12-07).
    extra.demotedAdmin = { ...actors.admin, role: 'member' };
    extra.formerAdmin = { ...(await addUser(company(), 'member')), role: 'admin' };
  });

  const everyone = () => [...Object.values(actors), ...Object.values(extra)];

  /** The actors `check` lets through, asked one at a time. */
  async function oneAtATime(check: (actor: Actor) => Promise<boolean>): Promise<Set<Actor>> {
    const allowed = new Set<Actor>();
    for (const actor of everyone()) {
      if (await check(actor)) allowed.add(actor);
    }
    return allowed;
  }

  /** Readable names of the actors, sorted, so a failure says who differs. */
  function names(set: Set<Actor>): string[] {
    const named = { ...actors, ...extra } as Record<string, Actor>;
    return Object.keys(named)
      .filter((name) => set.has(named[name]!))
      .sort();
  }

  const taskCases = ['team', 'members', 'closed', 'other', 'followed'] as const;
  type TaskCase = (typeof taskCases)[number];
  const taskIdOf = (which: TaskCase) => (which === 'followed' ? followed.taskId : task[which]);
  const boardIdOf = (which: TaskCase) => (which === 'followed' ? followed.boardId : board[which]);

  test.each(taskCases)(
    'actorsWhoSeeTask on the %s task gives exactly the actors canSeeTask lets through',
    async (which) => {
      const taskId = taskIdOf(which);
      const expected = await oneAtATime((actor) => canSeeTask(db, actor, taskId));

      const answered = await actorsWhoSeeTask(db, everyone(), taskId);

      expect(names(answered)).toEqual(names(expected));
    },
  );

  test.each(taskCases)(
    'actorsWhoSeeBoard on the %s board gives exactly the actors canSeeBoard lets through',
    async (which) => {
      const boardId = boardIdOf(which);
      const expected = await oneAtATime((actor) => canSeeBoard(db, actor, boardId));

      const answered = await actorsWhoSeeBoard(db, everyone(), boardId);

      expect(names(answered)).toEqual(names(expected));
    },
  );

  test('a follower sees the followed task in the batch, never its board', async () => {
    const onTask = await actorsWhoSeeTask(db, everyone(), followed.taskId);
    const onBoard = await actorsWhoSeeBoard(db, everyone(), followed.boardId);

    expect(onTask.has(extra.follower)).toBe(true);
    expect(onTask.has(extra.guestFollower)).toBe(true);
    expect(onBoard.has(extra.follower)).toBe(false);
  });

  test('an actor whose role says admin is no administrator unless their profile is', async () => {
    const onClosedBoard = await actorsWhoSeeBoard(db, everyone(), board.closed);

    expect(onClosedBoard.has(extra.formerAdmin)).toBe(false);
    expect(onClosedBoard.has(extra.demotedAdmin)).toBe(true);
    expect(await canSeeBoard(db, extra.formerAdmin, board.closed)).toBe(false);
  });

  test('an unknown task or board, and nobody to ask, give nobody', async () => {
    expect((await actorsWhoSeeTask(db, everyone(), newId())).size).toBe(0);
    expect((await actorsWhoSeeBoard(db, everyone(), newId())).size).toBe(0);
    expect((await actorsWhoSeeTask(db, [], task.team)).size).toBe(0);
  });
});
