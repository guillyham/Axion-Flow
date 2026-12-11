// The permission matrix (spec §23, CLAUDE.md "Suites to grow"): every switch of the catalogue that
// guards an action, against that action through REST. A person whose profile has every switch but
// that one gets 403 naming it; with the switch on, the same request goes through. Board switches
// have their own block ("board lines"): at os que administra, todos, or off, as a board admin or
// not.
//
// A switch over a whole screen that is hidden without it (Relatórios › Personalizados, Webhooks)
// answers 404, not 403: what the person cannot see does not exist for them (spec §11).
//
// Every switch of the catalogue has one row, and every reach of every switch that has reaches has
// one too (the last block): a new switch or reach fails the coverage tests until its row joins.
import { taskTypes } from '@rr/db';
import {
  newId,
  permissionKeyList,
  REACHES,
  widestReach,
  type PermissionKey,
  type PermissionReach,
} from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let admin: TestUser;
let probe: TestUser;
/** In the probe's team, Produto. */
let teammate: TestUser;
let adminCookie: string;
let probeCookie: string;
let probeProfileId: string;
let teamId: string;
/** A team board: the probe sees it through the team, and is not one of its members. */
let boardId: string;
let backlogId: string;
let workingId: string;
let deliveredId: string;
/** Every task belongs to a project; the matrix's tasks all go into this one. */
let taskProjectId: string;

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function asAdmin(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  payload?: unknown,
) {
  const res = await call(adminCookie, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

/**
 * Sets the probe's profile to exactly these switches, each at its widest reach unless `reaches`
 * names another: a reach set by one test never carries over to the next.
 */
async function grantProbe(
  grants: readonly PermissionKey[],
  reaches: Partial<Record<PermissionKey, PermissionReach>> = {},
): Promise<void> {
  const widest: Partial<Record<PermissionKey, PermissionReach>> = {};
  for (const key of grants) {
    const reach = widestReach(key);
    if (reach !== null) widest[key] = reach;
  }
  await asAdmin('PATCH', `/permission-profiles/${probeProfileId}`, {
    grants: [...grants],
    reaches: { ...widest, ...reaches },
  });
}

const allBut = (missing: PermissionKey) => permissionKeyList.filter((key) => key !== missing);

let sequence = 0;
const unique = (prefix: string) => `${prefix} ${++sequence}`;

/**
 * A task by the admin on the team board, with the probe assigned when `own`, or `assigneeIds`
 * when given.
 */
async function adminTask(
  opts: { own?: boolean; stageId?: string; assigneeIds?: string[]; typeId?: string } = {},
): Promise<number> {
  const assigneeIds = opts.assigneeIds ?? (opts.own ? [probe.id] : []);
  const task = await asAdmin('POST', '/tasks', {
    boardId,
    projectId: taskProjectId,
    title: unique('Tarefa'),
    ...(assigneeIds.length > 0 ? { assigneeIds } : {}),
    ...(opts.typeId ? { typeId: opts.typeId } : {}),
  });
  if (opts.stageId) await asAdmin('POST', `/tasks/${task.number}/move`, { stageId: opts.stageId });
  return task.number;
}

let ruledStageId: string | undefined;

/** A column of the team board that asks for an attachment .sql (Regras de colunas), made once. */
async function ruledStage(): Promise<string> {
  if (ruledStageId !== undefined) return ruledStageId;
  const stage = await asAdmin('POST', `/boards/${boardId}/stages`, { name: 'Com script' });
  await asAdmin('POST', `/boards/${boardId}/column-rules`, {
    stageId: stage.id,
    requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
    taskTypeIds: null,
  });
  ruledStageId = stage.id as string;
  return ruledStageId;
}

type Action = {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  payload?: unknown;
};

/** A past day for time and justifications: the company refuses days still to come. */
const PAST_DAY = '2026-11-27';

/**
 * Each guarded switch, with a request it guards (built fresh for each try). `hiddenWithout`: the
 * screen behind it is hidden without the switch, so the answer is a 404.
 */
const rows: {
  permission: PermissionKey;
  hiddenWithout?: true;
  action: () => Promise<Action>;
}[] = [
  {
    permission: 'boards.create',
    action: async () => ({ method: 'POST', path: '/boards', payload: { name: unique('Quadro') } }),
  },
  {
    permission: 'boards.edit_stages',
    action: async () => ({
      method: 'POST',
      path: `/boards/${boardId}/stages`,
      payload: { name: unique('Etapa'), before: deliveredId },
    }),
  },
  {
    // Acesso › Equipes: a tick opens the board to one more team.
    permission: 'boards.edit_settings',
    action: async () => {
      const team = await asAdmin('POST', '/teams', { name: unique('Equipe') });
      return { method: 'POST', path: `/boards/${boardId}/teams`, payload: { teamId: team.id } };
    },
  },
  {
    permission: 'boards.manage_members',
    action: async () => {
      const person = await createTestUser(t.db, admin, { role: 'member' });
      return { method: 'POST', path: `/boards/${boardId}/members`, payload: { userId: person.id } };
    },
  },
  {
    permission: 'boards.manage_rules',
    action: async () => ({
      method: 'PUT',
      path: `/boards/${boardId}/chain-rules`,
      payload: { rules: [] },
    }),
  },
  {
    // Excluir quadro: an empty board the probe sees through the team.
    permission: 'boards.archive',
    action: async () => {
      const board = await asAdmin('POST', '/boards', {
        name: unique('Quadro vazio'),
        teamIds: [teamId],
      });
      return { method: 'DELETE', path: `/boards/${board.id}` };
    },
  },
  {
    permission: 'tasks.create',
    action: async () => ({
      method: 'POST',
      path: '/tasks',
      payload: { boardId, projectId: taskProjectId, title: unique('Nova') },
    }),
  },
  {
    permission: 'tasks.edit',
    action: async () => ({
      method: 'PATCH',
      path: `/tasks/${await adminTask()}`,
      payload: { title: unique('De outra pessoa') },
    }),
  },
  {
    permission: 'tasks.delete',
    action: async () => ({ method: 'DELETE', path: `/tasks/${await adminTask()}` }),
  },
  {
    // Atribuir: whoever is put on someone else's task (the reaches are tried further down).
    permission: 'tasks.assign',
    action: async () => ({
      method: 'PATCH',
      path: `/tasks/${await adminTask()}`,
      payload: { assigneeIds: [teammate.id] },
    }),
  },
  {
    permission: 'tasks.reopen',
    action: async () => ({
      method: 'POST',
      // Reopening also requires assignment; this row isolates the permission switch.
      path: `/tasks/${await adminTask({ stageId: deliveredId, own: true })}/move`,
      payload: { stageId: backlogId },
    }),
  },
  {
    // Into a column whose rule the task does not meet, confirmed with the override.
    permission: 'tasks.move_without_requirements',
    action: async () => ({
      method: 'POST',
      path: `/tasks/${await adminTask()}/move`,
      payload: { stageId: await ruledStage(), overrideColumnRules: true },
    }),
  },
  {
    permission: 'time.adjust_own',
    action: async () => ({
      method: 'POST',
      path: `/tasks/${await adminTask({ own: true })}/time-entries`,
      payload: { workedOn: PAST_DAY, durationSeconds: 600 },
    }),
  },
  {
    // Ajustar › Justificar o dia: its own switch, apart from adding or removing hours.
    permission: 'time.justify_days',
    action: async () => ({
      method: 'POST',
      path: '/me/time-justifications',
      payload: { workedOn: PAST_DAY, reason: null, details: unique('Consulta médica') },
    }),
  },
  {
    permission: 'time.see_others',
    action: async () => ({
      method: 'GET',
      path: `/time-entries?userId=${admin.id}&from=2026-11-01&to=2026-11-30`,
    }),
  },
  {
    permission: 'reports.company',
    action: async () => ({ method: 'GET', path: '/reports/options' }),
  },
  {
    permission: 'reports.custom',
    hiddenWithout: true,
    action: async () => ({ method: 'GET', path: '/reports/custom' }),
  },
  {
    permission: 'integrations.api_tokens',
    action: async () => ({
      method: 'POST',
      path: '/integrations/bots',
      payload: { name: unique('Robô') },
    }),
  },
  {
    permission: 'integrations.webhooks',
    hiddenWithout: true,
    action: async () => ({ method: 'GET', path: '/integrations/webhooks' }),
  },
  {
    permission: 'people.invite',
    action: async () => ({
      method: 'POST',
      path: '/users',
      payload: {
        username: `convite-${newId().toLowerCase()}`,
        name: 'Convidada',
        role: 'member',
        password: 'senha-inicial-123',
      },
    }),
  },
  {
    permission: 'people.edit',
    action: async () => {
      const person = await createTestUser(t.db, admin, { role: 'member' });
      return { method: 'PATCH', path: `/users/${person.id}`, payload: { name: unique('Nome') } };
    },
  },
  {
    permission: 'people.deactivate',
    action: async () => {
      const person = await createTestUser(t.db, admin, { role: 'member' });
      return { method: 'PATCH', path: `/users/${person.id}`, payload: { isActive: false } };
    },
  },
  {
    permission: 'people.bind_profiles',
    action: async () => {
      const person = await createTestUser(t.db, admin, { role: 'member' });
      return {
        method: 'PUT',
        path: `/permission-profiles/${probeProfileId}/people`,
        payload: { userIds: [person.id] },
      };
    },
  },
  {
    permission: 'people.manage_profiles',
    action: async () => ({
      method: 'POST',
      path: '/permission-profiles',
      payload: { name: unique('Perfil') },
    }),
  },
  {
    permission: 'lists.task_types',
    action: async () => ({
      method: 'POST',
      path: '/task-types',
      payload: { name: unique('Tipo') },
    }),
  },
  {
    permission: 'lists.tags',
    action: async () => ({ method: 'POST', path: '/tags', payload: { name: unique('Tag') } }),
  },
  {
    permission: 'lists.justification_reasons',
    action: async () => ({
      method: 'POST',
      path: '/justification-reasons',
      payload: { name: unique('Motivo') },
    }),
  },
  {
    permission: 'lists.teams',
    action: async () => ({ method: 'POST', path: '/teams', payload: { name: unique('Equipe') } }),
  },
  {
    permission: 'lists.clients_and_projects',
    action: async () => ({
      method: 'POST',
      path: '/clients',
      payload: { name: unique('Cliente') },
    }),
  },
  {
    // A holiday of the whole company: this switch alone, not Editar pessoas.
    permission: 'lists.schedules_and_calendar',
    action: async () => ({
      method: 'POST',
      path: '/holidays',
      payload: {
        name: unique('Feriado'),
        holidayOn: new Date(Date.UTC(2040, 0, 1 + sequence)).toISOString().slice(0, 10),
      },
    }),
  },
];

/**
 * One row for each reach of each switch that has reaches (`REACHES`): a request inside the reach
 * that is allowed, and, where a narrower reach leaves something out, one outside it that is
 * refused with the permission and the reach. The widest reach has nothing outside.
 */
type ReachRow = {
  permission: PermissionKey;
  reach: PermissionReach;
  inside: () => Promise<Action>;
  outside?: () => Promise<Action>;
};
beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  ({ admin } = await seedCompany(t.db));
  taskProjectId = await createTestProject(t.db, admin);
  probe = await createTestUser(t.db, admin, { role: 'member', name: 'Sonda' });
  adminCookie = await loginAs(app, admin);

  const profile = await asAdmin('POST', '/permission-profiles', { name: 'Sonda' });
  probeProfileId = profile.id;
  await asAdmin('PUT', `/permission-profiles/${probeProfileId}/people`, { userIds: [probe.id] });
  // After the binding, which signs the person out (a new profile ends their sessions).
  probeCookie = await loginAs(app, probe);

  const team = await asAdmin('POST', '/teams', { name: 'Produto' });
  teamId = team.id;
  await asAdmin('POST', `/teams/${teamId}/members`, { userId: probe.id });
  teammate = await createTestUser(t.db, admin, { role: 'member', name: 'Colega' });
  await asAdmin('POST', `/teams/${teamId}/members`, { userId: teammate.id });
  const board = await asAdmin('POST', '/boards', { name: 'Quadro da equipe', teamIds: [teamId] });
  boardId = board.id;
  backlogId = board.stages[0].id;
  workingId = (await asAdmin('POST', `/boards/${boardId}/stages`, { name: 'Fazendo' })).id;
  deliveredId = (
    await asAdmin('POST', `/boards/${boardId}/stages`, { name: 'Entregue', timeBehaviour: 'done' })
  ).id;
});

afterAll(async () => {
  await t?.close();
});

test('every guarded switch has one row, and every row is a switch of the catalogue', () => {
  const permissions = rows.map((row) => row.permission);
  expect(new Set(permissions).size).toBe(permissions.length);
  for (const permission of permissions) expect(permissionKeyList).toContain(permission);
  expect(permissionKeyList.filter((permission) => !permissions.includes(permission))).toEqual([]);
});

test('every reach of every switch that has reaches has one row', () => {
  const wanted = Object.entries(REACHES).flatMap(([permission, reaches]) =>
    reaches.map((reach) => `${permission} at ${reach}`),
  );
  const found = reachRows.map((row) => `${row.permission} at ${row.reach}`);
  expect(new Set(found).size).toBe(found.length);
  expect(wanted.filter((reach) => !found.includes(reach))).toEqual([]);
  expect(found.filter((reach) => !wanted.includes(reach))).toEqual([]);
});

test('team task types obey lists.teams independently of team creation', async () => {
  await grantProbe(allBut('lists.teams'));
  const denied = await call(probeCookie, 'PUT', `/teams/${teamId}/task-types`, { taskTypeIds: [] });
  expect(denied.status).toBe(403);
  expect(denied.body.error.details).toEqual({ permission: 'lists.teams' });
  await grantProbe(permissionKeyList);
  expect(
    (await call(probeCookie, 'PUT', `/teams/${teamId}/task-types`, { taskTypeIds: [] })).status,
  ).toBe(200);
});

// Owner, 2026-12-11: whoever has access to a board may act on it. Seeing it through a team is
// enough to move its tasks, without being one of the board's people; what one may do there is
// Editar tarefas alone.
test('whoever sees a board moves its tasks, also into another board they see', async () => {
  await grantProbe(['tasks.edit']);
  const within = await adminTask();
  const moved = await call(probeCookie, 'POST', `/tasks/${within}/move`, { stageId: workingId });
  expect(moved.status, JSON.stringify(moved.body)).toBe(200);

  const other = await asAdmin('POST', '/boards', { name: unique('Outro'), teamIds: [teamId] });
  const across = await call(probeCookie, 'POST', `/tasks/${within}/move`, {
    boardId: other.id,
    stageId: other.stages[0].id,
  });
  expect(across.status, JSON.stringify(across.body)).toBe(200);
  expect(across.body.boardId).toBe(other.id);

  await grantProbe(allBut('tasks.edit'));
  const refused = await call(probeCookie, 'POST', `/tasks/${within}/move`, {
    boardId,
    stageId: backlogId,
  });
  expect(refused.status).toBe(403);
  expect(refused.body.error.details).toEqual({ permission: 'tasks.edit' });
});

test('a board one does not see stays a 404 as the place to move to', async () => {
  await grantProbe(permissionKeyList);
  const hidden = await asAdmin('POST', '/boards', { name: unique('Escondido') });
  const number = await adminTask();
  const res = await call(probeCookie, 'POST', `/tasks/${number}/move`, {
    boardId: hidden.id,
    stageId: hidden.stages[0].id,
  });
  expect(res.status).toBe(404);
});

// The order and "Automático" are the whole board's, so a person who edits only some of its tasks
// does not set them (review of 2026-12-11: at "as próprias", an empty column was enough to).
test('organizing a column asks Editar tarefas at todas: it sets the order of everybody’s cards', async () => {
  const organize = () =>
    call(probeCookie, 'POST', `/stages/${workingId}/organize`, { order: ['urgent'] });
  for (const reach of ['own', 'team'] as const) {
    await grantProbe(['tasks.edit'], { 'tasks.edit': reach });
    const narrow = await organize();
    expect(narrow.status, JSON.stringify(narrow.body)).toBe(403);
    expect(narrow.body.error.details).toEqual({ permission: 'tasks.edit', reach });
  }
  await grantProbe(allBut('tasks.edit'));
  const refused = await organize();
  expect(refused.status, JSON.stringify(refused.body)).toBe(403);
  expect(refused.body.error.details).toEqual({ permission: 'tasks.edit' });
  await grantProbe(['tasks.edit']);
  expect((await organize()).status).toBe(200);
});

test('a delivered task may be reopened into any open board one sees', async () => {
  await grantProbe(['tasks.edit', 'tasks.reopen']);
  const number = await adminTask({ own: true, stageId: deliveredId });
  const options = await call(probeCookie, 'GET', `/tasks/${number}/reopen-options`);
  expect(options.status, JSON.stringify(options.body)).toBe(200);
  expect(options.body.boards.map((board: { id: string }) => board.id)).toContain(boardId);
});

describe.each(rows)('$permission', ({ permission, hiddenWithout, action }) => {
  test('without it: 403 naming the missing switch, or 404 where the screen is hidden', async () => {
    await grantProbe(allBut(permission));
    const { method, path, payload } = await action();
    const res = await call(probeCookie, method, path, payload);
    if (hiddenWithout) {
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      return;
    }
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'forbidden', details: { permission } });
  });

  test('with it: allowed', async () => {
    await grantProbe(permissionKeyList);
    const { method, path, payload } = await action();
    const res = await call(probeCookie, method, path, payload);
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  });
});

// Editar and Excluir tarefas reach the probe's own tasks, its team's or every task it sees. A task
// is its own when it created it or is assigned to it, its team's when a teammate created it or is
// assigned to it (the admin is in no team of the probe's). Outside the reach: 403 naming the
// permission and the reach the probe has; with the switch off, the permission alone.
type Whose = 'own' | 'team' | 'other';
/** A task of the probe's, of its team's or of someone else's, moved into `stageId` when given. */
const taskOf = (whose: Whose, stageId?: string) => {
  if (whose === 'own') return adminTask({ own: true, stageId });
  if (whose === 'team') return adminTask({ assigneeIds: [teammate.id], stageId });
  return adminTask({ stageId });
};
/** At this reach, on a task that is whose: allowed or not. */
const taskReachCases: [PermissionReach, Whose, boolean][] = [
  ['own', 'own', true],
  ['own', 'team', false],
  ['own', 'other', false],
  ['team', 'own', true],
  ['team', 'team', true],
  ['team', 'other', false],
  ['all', 'own', true],
  ['all', 'team', true],
  ['all', 'other', true],
];

describe('task reaches × whose task it is', () => {
  const requests: Record<'tasks.edit' | 'tasks.delete', (number: number) => Action> = {
    'tasks.edit': (number) => ({
      method: 'PATCH',
      path: `/tasks/${number}`,
      payload: { title: unique('Alcance') },
    }),
    'tasks.delete': (number) => ({ method: 'DELETE', path: `/tasks/${number}` }),
  };

  describe.each(['tasks.edit', 'tasks.delete'] as const)('%s', (permission) => {
    test.each(taskReachCases)(
      'at %s, on a task that is %s: allowed %s',
      async (reach, whose, allowed) => {
        await grantProbe(permissionKeyList, { [permission]: reach });
        const { method, path, payload } = requests[permission](await taskOf(whose));
        const res = await call(probeCookie, method, path, payload);
        if (allowed) {
          expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
          return;
        }
        expect(res.status, JSON.stringify(res.body)).toBe(403);
        expect(res.body.error).toMatchObject({ code: 'forbidden' });
        expect(res.body.error.details).toEqual({ permission, reach });
      },
    );

    test('switched off: 403 naming the permission alone', async () => {
      await grantProbe(allBut(permission));
      const { method, path, payload } = requests[permission](await taskOf('own'));
      const res = await call(probeCookie, method, path, payload);
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error.details).toEqual({ permission });
    });
  });

  // Regression (review of 2026-12-11): the command asked Editar tarefas of the task before Excluir
  // tarefas, so a wide Excluir stopped where a narrow Editar did, while the screen offered Excluir.
  describe.each([
    ['as próprias', { 'tasks.edit': 'own' }],
    ['da equipe', { 'tasks.edit': 'team' }],
  ] as const)('Excluir at todas with Editar at %s', (_words, reaches) => {
    test('deletes someone else’s task, alone and in bulk, and is told so', async () => {
      await grantProbe(permissionKeyList, reaches);
      const alone = await taskOf('other');
      const inBulk = await taskOf('other');

      const told = await call(probeCookie, 'GET', `/tasks/${alone}`);
      expect(told.body).toMatchObject({ canEdit: false, canDelete: true });

      const deleted = await call(probeCookie, 'DELETE', `/tasks/${alone}`);
      expect(deleted.status, JSON.stringify(deleted.body)).toBe(204);
      const bulk = await call(probeCookie, 'POST', '/tasks/bulk', {
        numbers: [inBulk],
        action: { kind: 'delete' },
      });
      expect(bulk.body).toMatchObject({ changed: [inBulk], refused: [] });
    });

    test('still edits only within Editar', async () => {
      await grantProbe(permissionKeyList, reaches);
      const { method, path, payload } = requests['tasks.edit'](await taskOf('other'));

      const res = await call(probeCookie, method, path, payload);

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error.details).toEqual({
        permission: 'tasks.edit',
        reach: reaches['tasks.edit'],
      });
    });
  });

  test('Excluir with Editar off: deletes, alone and in bulk, and edits nothing', async () => {
    await grantProbe(allBut('tasks.edit'));
    const alone = await taskOf('other');
    const inBulk = await taskOf('other');

    expect((await call(probeCookie, 'DELETE', `/tasks/${alone}`)).status).toBe(204);
    const bulk = await call(probeCookie, 'POST', '/tasks/bulk', {
      numbers: [inBulk],
      action: { kind: 'delete' },
    });

    expect(bulk.status, JSON.stringify(bulk.body)).toBe(200);
    expect(bulk.body.changed).toEqual([inBulk]);
  });

  test('bulk delete with Excluir off everywhere: refused before any task', async () => {
    await grantProbe(allBut('tasks.delete'));
    const res = await call(probeCookie, 'POST', '/tasks/bulk', {
      numbers: [await taskOf('own')],
      action: { kind: 'delete' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.details).toEqual({ permission: 'tasks.delete' });
  });

  test('the task screen is told what the reach allows: canEdit and canDelete', async () => {
    await grantProbe(permissionKeyList, { 'tasks.edit': 'team', 'tasks.delete': 'own' });
    const flags = async (whose: Whose) => {
      const res = await call(probeCookie, 'GET', `/tasks/${await taskOf(whose)}`);
      return { canEdit: res.body.canEdit, canDelete: res.body.canDelete };
    };
    expect(await flags('own')).toEqual({ canEdit: true, canDelete: true });
    expect(await flags('team')).toEqual({ canEdit: true, canDelete: false });
    expect(await flags('other')).toEqual({ canEdit: false, canDelete: false });
  });

  // The board's card menus offer Apagar and the editing buttons by these, task by task.
  test('the cards say the same: canEdit and canDelete on each', async () => {
    await grantProbe(permissionKeyList, { 'tasks.edit': 'team', 'tasks.delete': 'own' });
    const own = await taskOf('own');
    const team = await taskOf('team');
    const other = await taskOf('other');
    const cardsOf = async () => {
      const query = `boardId=${boardId}&order=newestCreated&limit=100`;
      const res = await call(probeCookie, 'GET', `/tasks/cards?${query}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return (number: number) => {
        const card = res.body.items.find((item: { number: number }) => item.number === number);
        return { canEdit: card.canEdit, canDelete: card.canDelete };
      };
    };
    const narrowed = await cardsOf();
    expect(narrowed(own)).toEqual({ canEdit: true, canDelete: true });
    expect(narrowed(team)).toEqual({ canEdit: true, canDelete: false });
    expect(narrowed(other)).toEqual({ canEdit: false, canDelete: false });

    await grantProbe(permissionKeyList);
    expect((await cardsOf())(other)).toEqual({ canEdit: true, canDelete: true });
  });

  // Review Focus 3: each task is checked on its own; the ones out of reach are refused alone.
  test('bulk delete at own: the own task goes, the other one is refused', async () => {
    await grantProbe(permissionKeyList, { 'tasks.delete': 'own' });
    const own = await taskOf('own');
    const other = await taskOf('other');
    const res = await call(probeCookie, 'POST', '/tasks/bulk', {
      numbers: [own, other],
      action: { kind: 'delete' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.changed).toEqual([own]);
    expect(res.body.refused).toMatchObject([
      { number: other, code: 'forbidden', details: { permission: 'tasks.delete', reach: 'own' } },
    ]);
  });

  test('bulk edit at own: the own task changes, the other one is refused', async () => {
    await grantProbe(permissionKeyList, { 'tasks.edit': 'own' });
    const own = await taskOf('own');
    const other = await taskOf('other');
    const res = await call(probeCookie, 'POST', '/tasks/bulk', {
      numbers: [own, other],
      action: { kind: 'setUrgent', isUrgent: true },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.changed).toEqual([own]);
    expect(res.body.refused).toMatchObject([
      { number: other, code: 'forbidden', details: { permission: 'tasks.edit', reach: 'own' } },
    ]);
  });

  test('bulk with Editar tarefas off everywhere: refused before any task', async () => {
    await grantProbe(allBut('tasks.edit'));
    const res = await call(probeCookie, 'POST', '/tasks/bulk', {
      numbers: [await taskOf('own')],
      action: { kind: 'setUrgent', isUrgent: true },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.details).toEqual({ permission: 'tasks.edit' });
  });

  // Posting a comment asks Editar tarefas on the task, where a followed task counts as one's own;
  // editing one's own comment asks the switch at any reach, whatever the task (the 1:1 port).
  test('comments at own: a colleague’s task 403, once followed 201', async () => {
    await grantProbe(permissionKeyList, { 'tasks.edit': 'own' });
    const other = await taskOf('other');
    const refused = await call(probeCookie, 'POST', `/tasks/${other}/comments`, { body: 'Oi' });
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'tasks.edit', reach: 'own' });

    await asAdmin('POST', `/tasks/${other}/followers`, { userId: probe.id });
    const allowed = await call(probeCookie, 'POST', `/tasks/${other}/comments`, { body: 'Oi' });
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(201);
  });

  test('comments at own: one’s own comment on a colleague’s task stays editable', async () => {
    await grantProbe(permissionKeyList);
    const other = await taskOf('other');
    const posted = await call(probeCookie, 'POST', `/tasks/${other}/comments`, { body: 'Oi' });
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);

    await grantProbe(permissionKeyList, { 'tasks.edit': 'own' });
    const edited = await call(probeCookie, 'PATCH', `/comments/${posted.body.id}`, {
      body: 'Olá',
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  });

  test('comments with Editar tarefas off: 403 naming the permission alone', async () => {
    await grantProbe(permissionKeyList);
    const own = await taskOf('own');
    const posted = await call(probeCookie, 'POST', `/tasks/${own}/comments`, { body: 'Oi' });
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);

    await grantProbe(allBut('tasks.edit'));
    const refused = await call(probeCookie, 'POST', `/tasks/${own}/comments`, { body: 'Oi' });
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'tasks.edit' });
    const notEdited = await call(probeCookie, 'PATCH', `/comments/${posted.body.id}`, {
      body: 'Olá',
    });
    expect(notEdited.status, JSON.stringify(notEdited.body)).toBe(403);
    expect(notEdited.body.error.details).toEqual({ permission: 'tasks.edit' });
  });
});

// Tarefas encadeadas of one task: its switch, its own steps, and Criar for a "Criar em outro
// quadro" rule that waits on it. Each changes the task, so each asks Editar tarefas on it.
describe('chain doors × whose task it is', () => {
  let chainTypeId: string;
  /** A column of the team board with a rule that creates a task on `targetBoardId`. */
  let ruledColumnId: string;
  let targetBoardId: string;
  let automationId: string;
  /** Sees the target board, shares no team with the probe. */
  let plannedPerson: TestUser;

  beforeAll(async () => {
    chainTypeId = (await asAdmin('POST', '/task-types', { name: 'Conferência' })).id;
    plannedPerson = await createTestUser(t.db, admin, { role: 'member', name: 'Quem confere' });
    targetBoardId = (
      await asAdmin('POST', '/boards', {
        name: 'Conferências',
        teamIds: [teamId],
        memberIds: [plannedPerson.id],
      })
    ).id;
    ruledColumnId = (await asAdmin('POST', `/boards/${boardId}/stages`, { name: 'Conferir' })).id;
    automationId = (
      await asAdmin('POST', `/boards/${boardId}/automations`, {
        name: 'Conferir em outro quadro',
        isEnabled: true,
        triggerStageId: ruledColumnId,
        taskTypeId: null,
        targetMode: 'fixed_board',
        targetNameStem: null,
        targetBoardId,
        createdTypeId: chainTypeId,
        missingEstimatePolicy: 'create_and_warn',
      })
    ).id;
  });

  const doors: { door: string; action: (whose: Whose) => Promise<Action> }[] = [
    {
      door: 'the switch',
      action: async (whose) => ({
        method: 'PUT',
        path: `/tasks/${await taskOf(whose)}/chain-enabled`,
        payload: { isEnabled: false },
      }),
    },
    {
      door: 'the steps',
      action: async (whose) => ({
        method: 'PUT',
        path: `/tasks/${await taskOf(whose)}/chain-steps`,
        payload: { steps: [{ typeId: chainTypeId, isOngoing: false }] },
      }),
    },
    {
      door: 'Criar for a board rule',
      action: async (whose) => ({
        method: 'POST',
        path: `/tasks/${await taskOf(whose, ruledColumnId)}/rule-tasks/${automationId}`,
      }),
    },
  ];

  describe.each(doors)('$door', ({ action }) => {
    test.each(taskReachCases)(
      'Editar tarefas at %s, on a task that is %s: allowed %s',
      async (reach, whose, allowed) => {
        await grantProbe(permissionKeyList, { 'tasks.edit': reach });
        const { method, path, payload } = await action(whose);

        const res = await call(probeCookie, method, path, payload);

        if (allowed) {
          expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
          return;
        }
        expect(res.status, JSON.stringify(res.body)).toBe(403);
        expect(res.body.error.details).toEqual({ permission: 'tasks.edit', reach });
      },
    );

    test('Editar tarefas off: 403 naming the permission alone', async () => {
      await grantProbe(allBut('tasks.edit'));
      const { method, path, payload } = await action('own');

      const res = await call(probeCookie, method, path, payload);

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error.details).toEqual({ permission: 'tasks.edit' });
    });
  });

  // Who the new task goes to was chosen in Planejamento, and the rule assigns them: the person
  // saying Criar picks nobody, so Atribuir tarefas is not asked.
  test('Criar without Atribuir tarefas: the rule still assigns the planned person', async () => {
    const source = await taskOf('own', ruledColumnId);
    await asAdmin('PUT', `/tasks/${source}/planned-assignees/${chainTypeId}`, {
      userId: plannedPerson.id,
    });
    await grantProbe(allBut('tasks.assign'));

    const res = await call(probeCookie, 'POST', `/tasks/${source}/rule-tasks/${automationId}`);

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.outcome).toBe('created');
    const created = await asAdmin('GET', `/tasks/${res.body.createdTaskNumber}`);
    expect(created.assignees.map((person: { id: string }) => person.id)).toEqual([
      plannedPerson.id,
    ]);
  });

  test('picking that planned person in Planejamento does ask Atribuir tarefas', async () => {
    const source = await taskOf('own', ruledColumnId);
    await grantProbe(permissionKeyList, { 'tasks.assign': 'team' });

    const res = await call(
      probeCookie,
      'PUT',
      `/tasks/${source}/planned-assignees/${chainTypeId}`,
      { userId: plannedPerson.id },
    );

    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.details).toEqual({ permission: 'tasks.assign', reach: 'team' });
  });

  test('Planejamento offers only the people Atribuir tarefas reaches', async () => {
    const source = await taskOf('own', ruledColumnId);
    const offered = async () => {
      const res = await call(probeCookie, 'GET', `/tasks/${source}/planning`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const people: { id: string }[] = res.body.groups[0].assignablePeople;
      return people.map((person) => person.id);
    };

    await grantProbe(permissionKeyList);
    expect(await offered()).toEqual(expect.arrayContaining([plannedPerson.id, admin.id]));
    await grantProbe(permissionKeyList, { 'tasks.assign': 'team' });
    const team = await offered();
    expect(team).not.toContain(plannedPerson.id);
    expect(team).not.toContain(admin.id);
    await grantProbe(allBut('tasks.assign'));
    expect(await offered()).toEqual([]);
  });
});

// Atribuir tarefas: wherever a person chooses who a task goes to, each person chosen is asked
// against the reach, the way Editar tarefas asks whose the task is. "Só a si" is the person alone.
describe('tasks.assign × who is assigned', () => {
  type Whom = 'self' | 'teammate' | 'someoneElse';
  /** Active, sees the team board (a member of it), and shares no team with the probe. */
  let someoneElse: TestUser;
  let dev: string;
  let review: string;
  /** A type whose tasks a board rule acts on: it will create a `dev`, then its step, a `review`. */
  let ruled: string;
  let automationId: string;
  const idOf = (whom: Whom) =>
    whom === 'self' ? probe.id : whom === 'teammate' ? teammate.id : someoneElse.id;
  const cases: [PermissionReach, Whom, boolean][] = [
    ['own', 'self', true],
    ['own', 'teammate', false],
    ['own', 'someoneElse', false],
    ['team', 'self', true],
    ['team', 'teammate', true],
    ['team', 'someoneElse', false],
    ['all', 'self', true],
    ['all', 'teammate', true],
    ['all', 'someoneElse', true],
  ];

  beforeAll(async () => {
    someoneElse = await createTestUser(t.db, admin, { role: 'member', name: 'Outra equipe' });
    await asAdmin('POST', `/boards/${boardId}/members`, { userId: someoneElse.id });
    const typeRow = async (name: string, isChainable: boolean) => {
      const [row] = await t.db
        .insert(taskTypes)
        .values({ companyId: admin.companyId, name, shortName: name, isChainable })
        .returning();
      return row!.id;
    };
    dev = await typeRow('Desenvolvimento', false);
    review = await typeRow('Revisão', true);
    ruled = await typeRow('Especificação', false);
    const target = await asAdmin('POST', '/boards', {
      name: 'Desenvolvimentos',
      teamIds: [teamId],
      memberIds: [someoneElse.id],
    });
    await asAdmin('PUT', `/boards/${target.id}/chain-rules`, {
      rules: [{ triggerTypeId: dev, followups: [{ typeId: review }] }],
    });
    const trigger = await asAdmin('POST', `/boards/${boardId}/stages`, { name: 'Especificada' });
    const rule = await asAdmin('POST', `/boards/${boardId}/automations`, {
      name: 'Desenvolver em outro quadro',
      isEnabled: true,
      triggerStageId: trigger.id,
      taskTypeId: ruled,
      targetMode: 'fixed_board',
      targetNameStem: null,
      targetBoardId: target.id,
      createdTypeId: dev,
      missingEstimatePolicy: 'create_and_warn',
    });
    automationId = rule.id;
  });

  /** Both the allowed and the refused answer of a door, against `allowed`. */
  function expectReach(res: Reply, reach: PermissionReach, allowed: boolean) {
    if (allowed) {
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
      return;
    }
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.details).toEqual({ permission: 'tasks.assign', reach });
  }

  /** A task with a one-step chain whose step has not been created yet: its id is the step's. */
  async function chainedTask(): Promise<{ number: number; followupId: string }> {
    const main = await asAdmin('POST', '/tasks', {
      boardId,
      projectId: taskProjectId,
      title: unique('Com encadeada'),
      typeId: dev,
      followups: [{ typeId: review }],
    });
    const full = await call(adminCookie, 'GET', `/tasks/${main.number}`);
    return { number: main.number, followupId: full.body.chain.followups[0].id };
  }

  /** A task the board rule acts on, the rule's `review` step planned for this person. */
  async function taskWithRuleStepFor(personId: string): Promise<number> {
    const number = await adminTask({ typeId: ruled });
    await asAdmin('PUT', `/tasks/${number}/planned-assignees/${review}`, { userId: personId });
    return number;
  }

  /** The steps after the rule's own task, each with the person planned for it. */
  async function ruleStepsOf(number: number) {
    const planning = await asAdmin('GET', `/tasks/${number}/planning`);
    type Row = { typeId: string; plannedAssignee: { id: string } | null };
    const groups = planning.groups as { automationId: string; rows: Row[] }[];
    const [, ...steps] = groups.find((group) => group.automationId === automationId)!.rows;
    return steps.map((step) => [step.typeId, step.plannedAssignee?.id ?? null]);
  }

  describe.each(cases)('at %s, assigning %s: allowed %s', (reach, whom, allowed) => {
    beforeEach(() => grantProbe(permissionKeyList, { 'tasks.assign': reach }));

    test('a new task', async () => {
      const res = await call(probeCookie, 'POST', '/tasks', {
        boardId,
        projectId: taskProjectId,
        title: unique('Nova'),
        assigneeIds: [idOf(whom)],
      });
      expectReach(res, reach, allowed);
    });

    test('a new task whose step is planned for the person', async () => {
      const res = await call(probeCookie, 'POST', '/tasks', {
        boardId,
        projectId: taskProjectId,
        title: unique('Nova'),
        typeId: dev,
        followups: [{ typeId: review }],
        followupDetails: [
          { typeId: review, maxDurationMinutes: null, plannedAssigneeId: idOf(whom) },
        ],
      });
      expectReach(res, reach, allowed);
    });

    test('editing the assignees of a task', async () => {
      const res = await call(probeCookie, 'PATCH', `/tasks/${await adminTask()}`, {
        assigneeIds: [idOf(whom)],
      });
      expectReach(res, reach, allowed);
    });

    test('adding an assignee in bulk', async () => {
      const inBulk = await adminTask();
      const res = await call(probeCookie, 'POST', '/tasks/bulk', {
        numbers: [inBulk],
        action: { kind: 'addAssignees', userIds: [idOf(whom)] },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.changed).toEqual(allowed ? [inBulk] : []);
      const beyond = { number: inBulk, code: 'forbidden' };
      const details = { permission: 'tasks.assign', reach };
      expect(res.body.refused).toMatchObject(allowed ? [] : [{ ...beyond, details }]);
    });

    test('taking an assignee off, and clearing them all in bulk', async () => {
      const assigned = () => adminTask({ assigneeIds: [idOf(whom)] });
      expectReach(
        await call(probeCookie, 'PATCH', `/tasks/${await assigned()}`, { assigneeIds: [] }),
        reach,
        allowed,
      );
      const inBulk = await assigned();
      const res = await call(probeCookie, 'POST', '/tasks/bulk', {
        numbers: [inBulk],
        action: { kind: 'clearAssignees' },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.changed).toEqual(allowed ? [inBulk] : []);
    });

    test('a clone leaves out the assignees who are beyond the reach', async () => {
      const original = await adminTask({ assigneeIds: [idOf(whom)] });
      const res = await call(probeCookie, 'POST', `/tasks/${original}/clone`, {
        boardId,
        stageId: backlogId,
        copy: { assignees: true },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect((res.body.assignees as { id: string }[]).map((a) => a.id)).toEqual(
        allowed ? [idOf(whom)] : [],
      );
    });

    test('a chain step’s planned person', async () => {
      const { followupId } = await chainedTask();
      const res = await call(probeCookie, 'PUT', `/followups/${followupId}/planned-assignee`, {
        userId: idOf(whom),
      });
      expectReach(res, reach, allowed);
    });

    // The person was chosen by whoever planned the step, so the one creating its task chooses nobody.
    // Regression (review of 2026-12-11): saving the chain without the step, then with it again, took
    // off the person planned for it, which the picker above refuses.
    test('removing a chain step planned for the person', async () => {
      const { number, followupId } = await chainedTask();
      await asAdmin('PUT', `/followups/${followupId}/planned-assignee`, { userId: idOf(whom) });

      const res = await call(probeCookie, 'PUT', `/tasks/${number}/chain-steps`, { steps: [] });

      expectReach(res, reach, allowed);
      const { chain } = await asAdmin('GET', `/tasks/${number}`);
      expect(chain?.followups ?? []).toHaveLength(allowed ? 0 : 1);
    });

    // Regression (review of 2026-12-11): the rule creates no task for a step left out, so the person
    // planned for it was never assigned, and saving the steps asked only Editar tarefas.
    test('removing a step a board rule will create, planned for the person', async () => {
      const number = await taskWithRuleStepFor(idOf(whom));

      const res = await call(probeCookie, 'PUT', `/tasks/${number}/planned-steps/${automationId}`, {
        typeIds: [],
      });

      expectReach(res, reach, allowed);
      expect(await ruleStepsOf(number)).toEqual(allowed ? [] : [[review, idOf(whom)]]);
    });

    test('creating a chain step’s task assigns the person planned, whatever the reach', async () => {
      const { followupId } = await chainedTask();
      await asAdmin('PUT', `/followups/${followupId}/planned-assignee`, { userId: idOf(whom) });
      const res = await call(probeCookie, 'POST', `/followups/${followupId}/create`);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
      const created = await call(adminCookie, 'GET', `/tasks/${res.body.number}`);
      const assigned = (created.body.assignees as { id: string }[]).map((a) => a.id);
      expect(assigned).toEqual([idOf(whom)]);
    });

    test('a clone’s chain keeps the planned person only within the reach', async () => {
      const { number, followupId } = await chainedTask();
      await asAdmin('PUT', `/followups/${followupId}/planned-assignee`, { userId: idOf(whom) });
      const res = await call(probeCookie, 'POST', `/tasks/${number}/clone`, {
        boardId,
        stageId: backlogId,
        copy: { followups: true },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const clone = await asAdmin('GET', `/tasks/${res.body.number}`);
      const [step] = clone.chain.followups as { plannedAssignee?: { id: string } }[];
      expect(step).toBeDefined();
      expect(step!.plannedAssignee?.id).toBe(allowed ? idOf(whom) : undefined);
    });
  });

  test('without Atribuir, a step is added before one planned for somebody, who stays', async () => {
    const number = await taskWithRuleStepFor(someoneElse.id);
    await grantProbe(allBut('tasks.assign'));

    const res = await call(probeCookie, 'PUT', `/tasks/${number}/planned-steps/${automationId}`, {
      typeIds: [ruled, review],
    });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await ruleStepsOf(number)).toEqual([
      [ruled, null],
      [review, someoneElse.id],
    ]);
  });

  test('switched off, creating a chain step’s task still assigns the person planned', async () => {
    const { followupId } = await chainedTask();
    await asAdmin('PUT', `/followups/${followupId}/planned-assignee`, { userId: teammate.id });
    await grantProbe(allBut('tasks.assign'));

    const res = await call(probeCookie, 'POST', `/followups/${followupId}/create`);

    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const created = await asAdmin('GET', `/tasks/${res.body.number}`);
    expect(created.assignees.map((a: { id: string }) => a.id)).toEqual([teammate.id]);
  });

  test('switched off, the chain still changes while nobody planned is taken off', async () => {
    const { number, followupId } = await chainedTask();
    await asAdmin('PUT', `/followups/${followupId}/planned-assignee`, { userId: teammate.id });
    await grantProbe(allBut('tasks.assign'));
    const save = (steps: { typeId: string; isOngoing: boolean }[]) =>
      call(probeCookie, 'PUT', `/tasks/${number}/chain-steps`, { steps });
    const planned = { typeId: review, isOngoing: false };
    const unplanned = { typeId: dev, isOngoing: false };

    expect((await save([unplanned, planned])).status).toBe(204);
    expect((await save([planned])).status).toBe(204);
    const { chain } = await asAdmin('GET', `/tasks/${number}`);
    expect(chain.followups[0].plannedAssignee.id).toBe(teammate.id);
  });

  test('switched off: 403 naming the permission alone', async () => {
    await grantProbe(allBut('tasks.assign'));
    const res = await call(probeCookie, 'POST', '/tasks', {
      boardId,
      projectId: taskProjectId,
      title: unique('Nova'),
      assigneeIds: [probe.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.details).toEqual({ permission: 'tasks.assign' });
  });

  test('a person who may not be assigned at all is still a 422 before any reach', async () => {
    await grantProbe(permissionKeyList, { 'tasks.assign': 'own' });
    const res = await call(probeCookie, 'POST', '/tasks', {
      boardId,
      projectId: taskProjectId,
      title: unique('Nova'),
      assigneeIds: [newId()],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.code).toBe('invalid_assignee');
  });

  test('starting the timer on a task nobody has assigns the person, with the switch off too', async () => {
    await grantProbe(allBut('tasks.assign'));
    const number = await adminTask();
    const res = await call(probeCookie, 'POST', `/tasks/${number}/timer/start`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const task = await call(adminCookie, 'GET', `/tasks/${number}`);
    expect((task.body.assignees as { id: string }[]).map((a) => a.id)).toEqual([probe.id]);
  });

  test('the people of a board are marked assignable only within the reach', async () => {
    await grantProbe(permissionKeyList, { 'tasks.assign': 'team' });
    const res = await call(probeCookie, 'GET', `/boards/${boardId}/people`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const assignable = (id: string) =>
      res.body.people.find((person: { id: string }) => person.id === id)?.assignable;
    expect(assignable(probe.id)).toBe(true);
    expect(assignable(teammate.id)).toBe(true);
    expect(assignable(someoneElse.id)).toBe(false);
    expect(res.body.userIds).toContain(someoneElse.id);
  });

  test('the capacity suggestions need Editar tarefas to reach the task as well', async () => {
    await grantProbe(permissionKeyList, { 'tasks.assign': 'all', 'tasks.edit': 'own' });
    await asAdmin('POST', '/tasks', {
      boardId,
      projectId: taskProjectId,
      title: unique('Sugerida alheia'),
      estimateMinutes: 30,
    });
    const res = await call(probeCookie, 'GET', `/users/${teammate.id}/capacity`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const flags = res.body.week.suggestions.map((s: { canAssign: boolean }) => s.canAssign);
    expect(flags.length).toBeGreaterThan(0);
    expect(flags.some(Boolean)).toBe(false);
  });

  test('the capacity suggestions offer Atribuir only for people within the reach', async () => {
    await grantProbe(permissionKeyList, { 'tasks.assign': 'team' });
    await asAdmin('POST', '/tasks', {
      boardId,
      projectId: taskProjectId,
      title: unique('Sugerida'),
      estimateMinutes: 30,
    });
    const canAssignFor = async (person: TestUser) => {
      const res = await call(probeCookie, 'GET', `/users/${person.id}/capacity`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body.week.suggestions.map((s: { canAssign: boolean }) => s.canAssign);
    };
    const forTeammate = await canAssignFor(teammate);
    const forSomeoneElse = await canAssignFor(someoneElse);
    expect(forTeammate.length).toBeGreaterThan(0);
    expect(forTeammate.every(Boolean)).toBe(true);
    expect(forSomeoneElse.length).toBeGreaterThan(0);
    expect(forSomeoneElse.some(Boolean)).toBe(false);
  });
});

// The board's settings, stages, members and rules, and archiving it, are lines of the profile
// like any other. At "os que administra" they work on the boards the probe administers only; at
// "todos" on every board it sees; off, not even as the board's admin (the company may take them
// away). The rows above try each on `boardId` (a team board); here the probe is made its admin, or
// not, to tell the two apart.
describe('board lines × the boards one administers', () => {
  const lines = rows.filter(({ permission }) =>
    [
      'boards.edit_settings',
      'boards.edit_stages',
      'boards.manage_members',
      'boards.manage_rules',
      'boards.archive',
    ].includes(permission),
  );
  // Archiving makes its own empty board, so it has no board to be an admin of before the call.
  const onTheTeamBoard = lines.filter(({ permission }) => permission !== 'boards.archive');

  /**
   * The probe is the team board's admin, or not on it at all (the teammate keeps it administered).
   */
  const setProbeAdmin = async (isAdmin: boolean) => {
    const board = await asAdmin('GET', `/boards/${boardId}`);
    const memberIds: string[] = board.members.map((entry: { userId: string }) => entry.userId);
    if (!memberIds.includes(teammate.id)) {
      await asAdmin('POST', `/boards/${boardId}/members`, { userId: teammate.id, isAdmin: true });
    }
    const probeIsAdmin = board.members.some(
      (entry: { userId: string; isAdmin: boolean }) => entry.userId === probe.id && entry.isAdmin,
    );
    if (probeIsAdmin === isAdmin) return;
    if (memberIds.includes(probe.id))
      await asAdmin('DELETE', `/boards/${boardId}/members/${probe.id}`);
    if (isAdmin) {
      await asAdmin('POST', `/boards/${boardId}/members`, { userId: probe.id, isAdmin: true });
    }
  };

  describe.each(onTheTeamBoard)('$permission', ({ permission, action }) => {
    test('at os que administra: allowed on their own board', async () => {
      await setProbeAdmin(true);
      await grantProbe(permissionKeyList, { [permission]: 'administered' });
      const { method, path, payload } = await action();
      const res = await call(probeCookie, method, path, payload);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    });

    test('at os que administra: 403 naming the reach on a board they do not administer', async () => {
      await setProbeAdmin(false);
      await grantProbe(permissionKeyList, { [permission]: 'administered' });
      const { method, path, payload } = await action();
      const res = await call(probeCookie, method, path, payload);
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error.details).toEqual({ permission, reach: 'administered' });
    });

    test('at todos: allowed on a board they do not administer', async () => {
      await setProbeAdmin(false);
      await grantProbe(permissionKeyList, { [permission]: 'all' });
      const { method, path, payload } = await action();
      const res = await call(probeCookie, method, path, payload);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    });

    test('off: 403 even as the board admin', async () => {
      await setProbeAdmin(true);
      await grantProbe(allBut(permission));
      const { method, path, payload } = await action();
      const res = await call(probeCookie, method, path, payload);
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error.details).toEqual({ permission });
    });
  });

  test('boards.archive at os que administra lets a board admin delete their empty board', async () => {
    await grantProbe(permissionKeyList, { 'boards.archive': 'administered' });
    const own = await asAdmin('POST', '/boards', { name: unique('Meu quadro'), teamIds: [teamId] });
    await asAdmin('POST', `/boards/${own.id}/members`, { userId: probe.id, isAdmin: true });
    const other = await asAdmin('POST', '/boards', { name: unique('Outro'), teamIds: [teamId] });

    const refused = await call(probeCookie, 'DELETE', `/boards/${other.id}`);
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({
      permission: 'boards.archive',
      reach: 'administered',
    });
    const deleted = await call(probeCookie, 'DELETE', `/boards/${own.id}`);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(204);
  });

  test('boards.archive at todos deletes an empty board they do not administer', async () => {
    await grantProbe(permissionKeyList, { 'boards.archive': 'all' });
    const other = await asAdmin('POST', '/boards', { name: unique('Outro'), teamIds: [teamId] });
    const res = await call(probeCookie, 'DELETE', `/boards/${other.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(204);
  });

  test('boards.archive off: 403 even for the admin of their own board', async () => {
    await grantProbe(allBut('boards.archive'));
    const own = await asAdmin('POST', '/boards', { name: unique('Meu quadro'), teamIds: [teamId] });
    await asAdmin('POST', `/boards/${own.id}/members`, { userId: probe.id, isAdmin: true });
    const res = await call(probeCookie, 'DELETE', `/boards/${own.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.details).toEqual({ permission: 'boards.archive' });
  });

  test('may not create boards: being a board admin adds nothing outside the board', async () => {
    await setProbeAdmin(true);
    await grantProbe([]);
    const res = await call(probeCookie, 'POST', '/boards', { name: unique('Quadro') });
    expect(res.status).toBe(403);
    expect(res.body.error.details).toEqual({ permission: 'boards.create' });
  });

  test('allowedBoardActions lists the lines that hold on that board', async () => {
    await setProbeAdmin(true);
    await grantProbe(allBut('boards.edit_stages'), {
      'boards.edit_settings': 'administered',
      'boards.manage_members': 'all',
    });
    const asAdminOf = await call(probeCookie, 'GET', `/boards/${boardId}`);
    expect(asAdminOf.body.allowedBoardActions.sort()).toEqual(
      [
        'boards.archive',
        'boards.edit_settings',
        'boards.manage_members',
        'boards.manage_rules',
      ].sort(),
    );
    await setProbeAdmin(false);
    const notAdmin = await call(probeCookie, 'GET', `/boards/${boardId}`);
    expect(notAdmin.body.allowedBoardActions.sort()).toEqual(
      ['boards.archive', 'boards.manage_members', 'boards.manage_rules'].sort(),
    );
  });

  // Quadros' ⋯ menus: each card says what the person may do on its board, as that board itself
  // does; being its admin alone gives nothing.
  test('GET /boards lists the same actions per board, and hasTasks only where they may delete it', async () => {
    const own = await asAdmin('POST', '/boards', { name: unique('Meu quadro'), teamIds: [teamId] });
    await asAdmin('POST', `/boards/${own.id}/members`, { userId: probe.id, isAdmin: true });
    const other = await asAdmin('POST', '/boards', { name: unique('Outro'), teamIds: [teamId] });
    const listed = async (id: string) => {
      const res = await call(probeCookie, 'GET', '/boards?limit=100');
      return res.body.items.find((board: { id: string }) => board.id === id);
    };

    await grantProbe(['boards.archive', 'boards.manage_rules'], {
      'boards.archive': 'administered',
      'boards.manage_rules': 'all',
    });
    expect(await listed(own.id)).toMatchObject({
      allowedBoardActions: ['boards.manage_rules', 'boards.archive'],
      hasTasks: false,
    });
    expect((await listed(other.id)).allowedBoardActions).toEqual(['boards.manage_rules']);
    expect(await listed(other.id)).not.toHaveProperty('hasTasks');

    await grantProbe([]);
    expect((await listed(own.id)).allowedBoardActions).toEqual([]);
    expect(await listed(own.id)).not.toHaveProperty('hasTasks');
  });
});

// A follower of a task on a board they cannot see (Seguidores, visibility.ts): they read the task
// and comment on it with a member's switches; the board stays a 404 and every other change is a
// 403 `follower_only`, asked before any switch.
describe('a follower × a task on a board they cannot see', () => {
  let follower: string;
  let followerId: string;
  let hiddenBoardId: string;
  let number: number;
  let hiddenTaskNumber: number;

  beforeAll(async () => {
    const person = await createTestUser(t.db, admin, { role: 'member', name: 'Seguidora' });
    followerId = person.id;
    follower = await loginAs(app, person);
    const hidden = await asAdmin('POST', '/boards', { name: unique('Quadro fechado') });
    hiddenBoardId = hidden.id;
    const onHiddenBoard = (title: string) =>
      asAdmin('POST', '/tasks', { boardId: hiddenBoardId, projectId: taskProjectId, title });
    number = (await onHiddenBoard('Seguida mx9')).number;
    hiddenTaskNumber = (await onHiddenBoard('Escondida mx9')).number;
    await asAdmin('POST', `/tasks/${number}/followers`, { userId: followerId });
  });

  const reads = [
    () => `/tasks/${number}`,
    () => `/tasks/${number}/comments`,
    () => `/tasks/${number}/log`,
    () => `/tasks/${number}/history`,
    () => `/tasks/${number}/attachments`,
    () => `/tasks/${number}/followers`,
    () => `/tasks/${number}/time`,
  ];
  test.each(reads.map((path) => ({ path })))('reads $path: 200', async ({ path }) => {
    const res = await call(follower, 'GET', path());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  const hiddenReads = [
    () => `/boards/${hiddenBoardId}`,
    () => `/boards/${hiddenBoardId}/task-counts`,
    () => `/boards/${hiddenBoardId}/people`,
    () => `/tasks?boardId=${hiddenBoardId}`,
    () => `/tasks/${hiddenTaskNumber}`,
  ];
  test.each(hiddenReads.map((path) => ({ path })))('reads $path: 404', async ({ path }) => {
    expect((await call(follower, 'GET', path())).status).toBe(404);
  });

  test('lists and search include the followed task, and only it', async () => {
    const listed = await call(follower, 'GET', '/tasks?limit=100');
    const searched = await call(follower, 'GET', '/search?q=mx9');
    expect(listed.body.items.map((task: any) => task.number)).toEqual([number]);
    expect(searched.body.tasks.map((task: any) => task.number)).toEqual([number]);
  });

  test('comments: allowed', async () => {
    const res = await call(follower, 'POST', `/tasks/${number}/comments`, {
      body: 'Estou de olho',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });

  const writes: { name: string; action: () => Promise<Action> }[] = [
    {
      name: 'edit',
      action: async () => ({
        method: 'PATCH',
        path: `/tasks/${number}`,
        payload: { title: 'Outro' },
      }),
    },
    {
      name: 'tags',
      action: async () => ({
        method: 'PUT',
        path: `/tasks/${number}/tags`,
        payload: { tagIds: [] },
      }),
    },
    {
      name: 'assign',
      action: async () => ({
        method: 'PATCH',
        path: `/tasks/${number}`,
        payload: { assigneeIds: [followerId] },
      }),
    },
    {
      name: 'clone',
      action: async () => ({
        method: 'POST',
        path: `/tasks/${number}/clone`,
        payload: { boardId, stageId: backlogId },
      }),
    },
    {
      name: 'timer',
      action: async () => ({ method: 'POST', path: `/tasks/${number}/timer/start` }),
    },
    {
      name: 'time',
      action: async () => ({
        method: 'POST',
        path: `/tasks/${number}/time-entries`,
        payload: { workedOn: '2026-11-27', durationSeconds: 600 },
      }),
    },
    {
      name: 'add a follower',
      action: async () => ({
        method: 'POST',
        path: `/tasks/${number}/followers`,
        payload: { userId: admin.id },
      }),
    },
    { name: 'delete', action: async () => ({ method: 'DELETE', path: `/tasks/${number}` }) },
  ];
  test.each(writes)(
    '$name: 403 follower_only, with the switches of a member',
    async ({ action }) => {
      const { method, path, payload } = await action();
      const res = await call(follower, method, path, payload);
      expect([res.status, res.body?.error?.details]).toEqual([403, { reason: 'follower_only' }]);
    },
  );
});

// The people switches can be delegated, so none of them leads to Administrador, however many a
// profile has (hardening 2026-12-07): the probe holds every switch and is still refused
// whatever only an administrator may do. The same requests succeed for the administrator.
describe('every switch × what only an administrator may do', () => {
  let administradorId: string;
  let otherProfileId: string;

  beforeAll(async () => {
    const profiles = await call(adminCookie, 'GET', '/permission-profiles');
    administradorId = profiles.body.items.find((p: any) => p.builtInRole === 'admin').id;
    otherProfileId = (await asAdmin('POST', '/permission-profiles', { name: unique('Outro') })).id;
  });

  /** `aboutOneself`: the probe's own place, which the administrator's request cannot mirror. */
  const administratorOnly: {
    name: string;
    aboutOneself?: true;
    action: () => Promise<Action>;
  }[] = [
    {
      name: 'create an administrator',
      action: async () => ({
        method: 'POST',
        path: '/users',
        payload: {
          username: `admin-${newId().toLowerCase()}`,
          name: 'Nova',
          role: 'admin',
          password: 'senha-inicial-123',
        },
      }),
    },
    {
      name: 'bind someone to Administrador (Perfis)',
      action: async () => {
        const person = await createTestUser(t.db, admin, { role: 'member' });
        return {
          method: 'PUT',
          path: `/permission-profiles/${administradorId}/people`,
          payload: { userIds: [person.id] },
        };
      },
    },
    {
      name: 'bind someone to Administrador (Usuários)',
      action: async () => {
        const person = await createTestUser(t.db, admin, { role: 'member' });
        return {
          method: 'PATCH',
          path: `/users/${person.id}`,
          payload: { profileId: administradorId },
        };
      },
    },
    {
      name: 'bind oneself to another profile',
      aboutOneself: true,
      action: async () => ({
        method: 'PUT',
        path: `/permission-profiles/${otherProfileId}/people`,
        payload: { userIds: [probe.id] },
      }),
    },
    {
      name: 'change one’s own profile',
      aboutOneself: true,
      action: async () => ({
        method: 'PATCH',
        path: `/permission-profiles/${probeProfileId}`,
        payload: { description: unique('Descrição') },
      }),
    },
    {
      name: 'make a bot on Administrador',
      action: async () => ({
        method: 'POST',
        path: '/integrations/bots',
        payload: { name: unique('Robô'), profileId: administradorId },
      }),
    },
  ];

  // Configurações › Importar is an Administrador's alone, like E-mail: hidden (404) from the rest.
  test('Importar: 404 to every switch, before Runrun.it is asked anything', async () => {
    await grantProbe(permissionKeyList);
    const start = {
      appKey: 'chave-da-matriz',
      userToken: 'token-da-matriz',
      stages: ['users'],
      boards: null,
      refresh: false,
      initialPassword: null,
    };
    const answers = [
      await call(probeCookie, 'GET', '/company/imports'),
      await call(probeCookie, 'GET', '/company/imports/runrunit'),
      await call(probeCookie, 'POST', '/company/imports/runrunit', start),
      await call(probeCookie, 'POST', '/company/imports/stop'),
    ];
    expect(answers.map((res) => res.status)).toEqual([404, 404, 404, 404]);
  });

  test.each(administratorOnly)('$name: 403 administrator_only', async ({ action }) => {
    await grantProbe(permissionKeyList);
    const { method, path, payload } = await action();
    const res = await call(probeCookie, method, path, payload);
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.details).toEqual({ reason: 'administrator_only' });
  });

  test.each(administratorOnly.filter((row) => !row.aboutOneself))(
    '$name: allowed for an administrator',
    async ({ action }) => {
      const { method, path, payload } = await action();
      const res = await call(adminCookie, method, path, payload);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    },
  );
});

// The ceiling of Vincular perfis (docs/permissions.md, "The ceiling"): nobody but an administrator
// gives a profile with a switch they lack, or with one that reaches further than theirs, by any of
// the ways a profile is given. The same rule as Gerenciar perfis, from the same code.
describe('Vincular perfis × a profile beyond one’s own', () => {
  /** A profile with only Excluir tarefas, "da equipe". */
  let givenProfileId: string;

  beforeAll(async () => {
    const profile = await asAdmin('POST', '/permission-profiles', {
      name: unique('Exclui da equipe'),
      grants: ['tasks.delete'],
      reaches: { 'tasks.delete': 'team' },
    });
    givenProfileId = profile.id;
  });

  const newPersonAs = (fields: object) => ({
    username: `vinculo-${newId().toLowerCase()}`,
    name: 'Pessoa nova',
    role: 'member',
    password: 'senha-inicial-123',
    ...fields,
  });

  const waysToBind: { name: string; action: () => Promise<Action> }[] = [
    {
      name: 'Perfis › Vincular pessoas',
      action: async () => {
        const person = await createTestUser(t.db, admin, { role: 'member' });
        return {
          method: 'PUT',
          path: `/permission-profiles/${givenProfileId}/people`,
          payload: { userIds: [person.id] },
        };
      },
    },
    {
      name: 'Usuários › the profile of a person',
      action: async () => {
        const person = await createTestUser(t.db, admin, { role: 'member' });
        return {
          method: 'PATCH',
          path: `/users/${person.id}`,
          payload: { profileId: givenProfileId },
        };
      },
    },
    {
      name: 'Usuários › a new person',
      action: async () => ({
        method: 'POST',
        path: '/users',
        payload: newPersonAs({ profileId: givenProfileId }),
      }),
    },
    {
      name: 'Integrações › a new bot',
      action: async () => ({
        method: 'POST',
        path: '/integrations/bots',
        payload: { name: unique('Robô'), profileId: givenProfileId },
      }),
    },
  ];

  describe.each(waysToBind)('$name', ({ action }) => {
    const bindAs = async (cookie: string) => {
      const { method, path, payload } = await action();
      return call(cookie, method, path, payload);
    };

    test('a switch one does not have: 403 naming it', async () => {
      await grantProbe(allBut('tasks.delete'));
      const res = await bindAs(probeCookie);
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error.details).toEqual({
        reason: 'administrator_only',
        permission: 'tasks.delete',
      });
    });

    test('a reach wider than one’s own: 403 naming the switch and one’s reach', async () => {
      await grantProbe(permissionKeyList, { 'tasks.delete': 'own' });
      const res = await bindAs(probeCookie);
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error.details).toEqual({
        reason: 'administrator_only',
        permission: 'tasks.delete',
        reach: 'own',
      });
    });

    test('nothing beyond one’s own: allowed', async () => {
      await grantProbe(permissionKeyList, { 'tasks.delete': 'team' });
      const res = await bindAs(probeCookie);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    });

    test('an administrator: allowed', async () => {
      const res = await bindAs(adminCookie);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    });
  });

  test('a new person by role: Gestor is a choice of profile, so the same 403', async () => {
    await grantProbe(allBut('reports.company'));
    const res = await call(probeCookie, 'POST', '/users', newPersonAs({ role: 'manager' }));
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.details).toEqual({
      reason: 'administrator_only',
      permission: 'reports.company',
    });
  });

  test('a new Membro or Convidado is what Convidar pessoas gives alone: no ceiling', async () => {
    await grantProbe(['people.invite', 'people.bind_profiles']);
    for (const role of ['member', 'guest']) {
      const res = await call(probeCookie, 'POST', '/users', newPersonAs({ role }));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
  });

  test('a bot with no profile chosen gets Somente leitura, which holds nothing: allowed', async () => {
    await grantProbe(['integrations.api_tokens']);
    const res = await call(probeCookie, 'POST', '/integrations/bots', { name: unique('Robô') });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });
});

// Seguidores › "pode editar" (visibility.ts canEditTask / canGrantTaskEdit): who may edit a task on
// a board only its members see, and who may give a follower that right. Everyone here has a
// member's switches (a board admin, a manager's); only their place around the task differs.
describe('editing a task and granting "pode editar" × who the person is to the task', () => {
  const cookies = {} as Record<'follower' | 'granted' | 'owner' | 'boardAdmin' | 'other', string>;
  const ids = {} as Record<keyof typeof cookies, string>;
  let number: number;

  beforeAll(async () => {
    const roles = {
      follower: 'member',
      granted: 'member',
      owner: 'member',
      boardAdmin: 'manager',
      other: 'member',
    } as const;
    for (const who of Object.keys(roles) as (keyof typeof roles)[]) {
      const person = await createTestUser(t.db, admin, { role: roles[who] });
      ids[who] = person.id;
      cookies[who] = await loginAs(app, person);
    }
    const closed = await asAdmin('POST', '/boards', { name: unique('Quadro dos membros') });
    await asAdmin('POST', `/boards/${closed.id}/members`, { userId: ids.owner });
    await asAdmin('POST', `/boards/${closed.id}/members`, {
      userId: ids.boardAdmin,
      isAdmin: true,
    });
    const created = await call(cookies.owner, 'POST', '/tasks', {
      boardId: closed.id,
      projectId: taskProjectId,
      title: 'Da dona',
    });
    number = created.body.number;
    await asAdmin('POST', `/tasks/${number}/followers`, { userId: ids.follower });
    await asAdmin('POST', `/tasks/${number}/followers`, { userId: ids.granted });
    await asAdmin('PATCH', `/tasks/${number}/followers/${ids.granted}`, { canEdit: true });
  });

  test.each([
    ['follower', 403],
    ['granted', 200],
    ['owner', 200],
    ['boardAdmin', 200],
    ['other', 404],
  ] as const)('%s editing the task: %s', async (who, status) => {
    const res = await call(cookies[who], 'PATCH', `/tasks/${number}`, { isUrgent: true });
    expect(res.status, JSON.stringify(res.body)).toBe(status);
  });

  test.each([
    ['follower', 403],
    ['granted', 403],
    ['owner', 200],
    ['boardAdmin', 200],
    ['other', 404],
  ] as const)('%s granting "pode editar": %s', async (who, status) => {
    const res = await call(cookies[who], 'PATCH', `/tasks/${number}/followers/${ids.follower}`, {
      canEdit: false,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(status);
  });
});

// The project page's Configurações tab (Empresa › Projetos › a project): each change it makes is
// guarded by "clientes e projetos", like Configurações › Projetos. Members see every project, so
// without the switch the change is a 403 (not a 404).
describe('lists.clients_and_projects × each change of a project', () => {
  let projectId: string;
  let otherClientId: string;

  beforeAll(async () => {
    const client = await asAdmin('POST', '/clients', { name: unique('Cliente') });
    otherClientId = (await asAdmin('POST', '/clients', { name: unique('Cliente') })).id;
    projectId = (await asAdmin('POST', '/projects', { clientId: client.id, name: 'Configurado' }))
      .id;
  });

  const changes: { change: string; payload: () => object }[] = [
    { change: 'close', payload: () => ({ isClosed: true }) },
    { change: 'reopen', payload: () => ({ isClosed: false }) },
    { change: 'rename', payload: () => ({ name: unique('Projeto') }) },
    { change: 'move to another client', payload: () => ({ clientId: otherClientId }) },
    { change: 'set the start day', payload: () => ({ startsOn: '2026-12-01' }) },
    { change: 'set the desired due day', payload: () => ({ desiredDueOn: '2027-01-15' }) },
    { change: 'edit the description', payload: () => ({ description: unique('Descrição') }) },
    // The probe is in the chosen team, so it still sees the project: a 403, not a 404.
    {
      change: 'restrict it to chosen people and teams',
      payload: () => ({ isVisibleToEveryone: false, viewerTeamIds: [teamId] }),
    },
    { change: 'open it to everyone again', payload: () => ({ isVisibleToEveryone: true }) },
  ];

  test.each(changes)('$change: 403 without it, allowed with it', async ({ payload }) => {
    await grantProbe(allBut('lists.clients_and_projects'));
    const denied = await call(probeCookie, 'PATCH', `/projects/${projectId}`, payload());
    expect(denied.status, JSON.stringify(denied.body)).toBe(403);
    expect(denied.body.error.details).toEqual({ permission: 'lists.clients_and_projects' });

    await grantProbe(permissionKeyList);
    const allowed = await call(probeCookie, 'PATCH', `/projects/${projectId}`, payload());
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
  });
});

// Tempo: one's own hours ask Ajustar registros próprios; anyone else's only an administrator may
// add, change or delete. Ver horas de outras pessoas reaches the team or everyone: every place
// that reads another person's time keeps to the people of the probe's team at "sua equipe".
describe('time × whose hours', () => {
  /** Active, sees the team board's tasks (it is an administrator's to see) and shares no team. */
  let outsider: TestUser;
  let taskNumber: number;

  const addFor = (userId: string, durationSeconds: number, by = adminCookie) =>
    call(by, 'POST', `/tasks/${taskNumber}/time-entries`, {
      workedOn: PAST_DAY,
      durationSeconds,
      userId,
    });
  const listOf = (userId: string, cookie = probeCookie) =>
    call(cookie, 'GET', `/time-entries?userId=${userId}&from=2026-11-01&to=2026-11-30`);

  beforeAll(async () => {
    outsider = await createTestUser(t.db, admin, { role: 'member', name: 'Fora da equipe' });
    await asAdmin('POST', `/boards/${boardId}/members`, { userId: outsider.id });
    taskNumber = await adminTask({ assigneeIds: [probe.id, teammate.id, outsider.id] });
    for (const [person, seconds] of [
      [probe, 600],
      [teammate, 1200],
      [outsider, 2400],
    ] as const) {
      expect((await addFor(person.id, seconds)).status).toBe(201);
    }
  });

  test('adjusting someone else’s hours: 403 administrator_only whatever the switches', async () => {
    await grantProbe(permissionKeyList);
    const added = await addFor(teammate.id, 300, probeCookie);
    expect(added.status, JSON.stringify(added.body)).toBe(403);
    expect(added.body.error.details).toEqual({ reason: 'administrator_only' });

    const entry = (await addFor(teammate.id, 300)).body;
    const changed = await call(probeCookie, 'PATCH', `/time-entries/${entry.id}`, {
      durationSeconds: 900,
    });
    const deleted = await call(probeCookie, 'DELETE', `/time-entries/${entry.id}`);
    expect(changed.status, JSON.stringify(changed.body)).toBe(403);
    expect(changed.body.error.details).toEqual({ reason: 'administrator_only' });
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(403);
    expect(deleted.body.error.details).toEqual({ reason: 'administrator_only' });
  });

  test('an administrator adjusts anyone’s hours; one’s own need only Ajustar registros próprios', async () => {
    const entry = await addFor(outsider.id, 300);
    expect(entry.status, JSON.stringify(entry.body)).toBe(201);
    const changed = await call(adminCookie, 'PATCH', `/time-entries/${entry.body.id}`, {
      durationSeconds: 900,
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);

    await grantProbe(permissionKeyList);
    const own = await call(probeCookie, 'POST', `/tasks/${taskNumber}/time-entries`, {
      workedOn: PAST_DAY,
      durationSeconds: 60,
    });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    const ownChanged = await call(probeCookie, 'PATCH', `/time-entries/${own.body.id}`, {
      durationSeconds: 120,
    });
    expect(ownChanged.status, JSON.stringify(ownChanged.body)).toBe(200);
    expect((await call(probeCookie, 'DELETE', `/time-entries/${own.body.id}`)).status).toBe(204);

    await grantProbe(allBut('time.adjust_own'));
    const refused = await call(probeCookie, 'POST', `/tasks/${taskNumber}/time-entries`, {
      workedOn: PAST_DAY,
      durationSeconds: 60,
    });
    expect(refused.status).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'time.adjust_own' });
  });

  test('Ver horas at team: a teammate’s list 200, a non-teammate’s 403 with the reach', async () => {
    await grantProbe(permissionKeyList, { 'time.see_others': 'team' });
    const mate = await listOf(teammate.id);
    expect(mate.status, JSON.stringify(mate.body)).toBe(200);
    expect(mate.body.items.length).toBeGreaterThan(0);
    expect((await listOf(probe.id)).status).toBe(200);
    const other = await listOf(outsider.id);
    expect(other.status, JSON.stringify(other.body)).toBe(403);
    expect(other.body.error.details).toEqual({ permission: 'time.see_others', reach: 'team' });

    await grantProbe(permissionKeyList);
    expect((await listOf(outsider.id)).status).toBe(200);
  });

  test('Ver horas at team: report people options and the timesheet keep to the team', async () => {
    // A board of its own, so its hours are these and nothing another test logged.
    const board = await asAdmin('POST', '/boards', {
      name: unique('Quadro das horas'),
      memberIds: [probe.id, teammate.id, outsider.id],
    });
    const task = await asAdmin('POST', '/tasks', {
      boardId: board.id,
      projectId: taskProjectId,
      title: 'Horas contadas',
      assigneeIds: [probe.id, teammate.id, outsider.id],
    });
    const seconds = { probe: 600, teammate: 1200, outsider: 2400 };
    for (const [userId, durationSeconds] of [
      [probe.id, seconds.probe],
      [teammate.id, seconds.teammate],
      [outsider.id, seconds.outsider],
    ]) {
      await asAdmin('POST', `/tasks/${task.number}/time-entries`, {
        workedOn: PAST_DAY,
        durationSeconds,
        userId,
      });
    }
    const period = { from: '2026-11-01', to: '2026-11-30' };
    const names = async () =>
      (await call(probeCookie, 'GET', '/reports/options')).body.users.map(
        (person: { id: string }) => person.id,
      );
    const totalSeconds = async (filters: object) =>
      (await call(probeCookie, 'POST', '/reports/timesheet', { ...period, ...filters })).body
        .totalSeconds;

    await grantProbe(permissionKeyList, { 'time.see_others': 'team' });
    const options = await names();
    expect(options).toEqual(expect.arrayContaining([probe.id, teammate.id]));
    expect(options).not.toContain(outsider.id);
    expect(await totalSeconds({ userId: outsider.id })).toBe(0);
    expect(await totalSeconds({ boardId: board.id })).toBe(seconds.probe + seconds.teammate);

    await grantProbe(permissionKeyList);
    expect(await names()).toContain(outsider.id);
    expect(await totalSeconds({ boardId: board.id })).toBe(
      seconds.probe + seconds.teammate + seconds.outsider,
    );
  });

  test('Ver horas at team: the hours answers count the team’s time only', async () => {
    const ask = async () =>
      (
        await call(
          probeCookie,
          'GET',
          `/ask?${new URLSearchParams({ q: 'quem mais trabalhou no quadro quadro da equipe?' })}`,
        )
      ).body.totals;

    await grantProbe(permissionKeyList, { 'time.see_others': 'team' });
    const atTeam = await ask();
    const teamNames = atTeam.people.map((person: { name: string }) => person.name);
    expect(teamNames).toEqual(expect.arrayContaining(['Sonda', 'Colega']));
    expect(teamNames).not.toContain('Fora da equipe');
    // The figures are not everyone's, and the answer says whose they are.
    expect(atTeam).toMatchObject({ isOwnTimeOnly: false, timeReach: 'team' });

    await grantProbe(permissionKeyList);
    const atAll = await ask();
    expect(atAll.people.map((person: { name: string }) => person.name)).toContain('Fora da equipe');
    expect(atAll.timeReach).toBe('all');
  });

  test('changing an entry: 404 when the task is seen but not the person, administrator_only when both are', async () => {
    // A guest sees the board's tasks as a member of it, but only themselves among the people.
    const guest = await createTestUser(t.db, admin, { role: 'guest', name: 'Convidada' });
    await asAdmin('POST', `/boards/${boardId}/members`, { userId: guest.id });
    const guestCookie = await loginAs(app, guest);
    const entry = (await addFor(teammate.id, 300)).body;
    expect((await call(guestCookie, 'GET', `/tasks/${taskNumber}`)).status).toBe(200);

    const unseen = {
      changed: await call(guestCookie, 'PATCH', `/time-entries/${entry.id}`, {
        durationSeconds: 9,
      }),
      deleted: await call(guestCookie, 'DELETE', `/time-entries/${entry.id}`),
    };
    expect(unseen.changed.status, JSON.stringify(unseen.changed.body)).toBe(404);
    expect(unseen.deleted.status, JSON.stringify(unseen.deleted.body)).toBe(404);

    await grantProbe(permissionKeyList);
    const seen = {
      changed: await call(probeCookie, 'PATCH', `/time-entries/${entry.id}`, {
        durationSeconds: 9,
      }),
      deleted: await call(probeCookie, 'DELETE', `/time-entries/${entry.id}`),
    };
    for (const reply of [seen.changed, seen.deleted]) {
      expect(reply.status, JSON.stringify(reply.body)).toBe(403);
      expect(reply.body.error.details).toEqual({ reason: 'administrator_only' });
    }
  });

  // A bot shares no team, so its own hours (it has none) are all "sua equipe" gives it.
  describe('a bot, by the reach of Ver horas', () => {
    const period = 'from=2026-11-01&to=2026-11-30';

    /** A bot on the team board, its profile with every switch and Ver horas as told. */
    async function botWith(seeOthers: 'off' | 'team' | 'all') {
      const isOff = seeOthers === 'off';
      const profile = await asAdmin('POST', '/permission-profiles', {
        name: unique('Robô'),
        grants: isOff ? allBut('time.see_others') : permissionKeyList,
        reaches: isOff ? {} : { 'time.see_others': seeOthers },
      });
      const bot = await asAdmin('POST', '/integrations/bots', {
        name: unique('Leitor'),
        profileId: profile.id,
      });
      await asAdmin('POST', `/boards/${boardId}/members`, { userId: bot.id });
      const headers = {
        'app-key': bot.credentials.appKey,
        'user-token': bot.credentials.userToken,
      };
      const read = async (path: string): Promise<Reply> => {
        const res = await app.inject({ method: 'GET', url: `/api/v1${path}`, headers });
        return { status: res.statusCode, body: res.json() };
      };
      return { id: bot.id as string, read };
    }
    type Bot = Awaited<ReturnType<typeof botWith>>;

    const teammatesEntries = (bot: Bot) =>
      bot.read(`/time-entries?userId=${teammate.id}&${period}`);
    const peopleInReports = async (bot: Bot): Promise<string[]> =>
      (await bot.read('/reports/options')).body.users.map((person: { id: string }) => person.id);
    const whoWorkedMost = async (bot: Bot) => {
      const question = new URLSearchParams({
        q: 'quem mais trabalhou no quadro quadro da equipe?',
      });
      const answer = await bot.read(`/ask?${question}`);
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return answer.body.totals;
    };

    test.each([
      ['off', { permission: 'time.see_others' }],
      ['team', { permission: 'time.see_others', reach: 'team' }],
    ] as const)(
      '%s: no list, report option or answer has another person’s hours',
      async (at, refusal) => {
        const bot = await botWith(at);

        const own = await bot.read(`/time-entries?${period}`);
        expect(own.status, JSON.stringify(own.body)).toBe(200);
        expect(own.body.items).toEqual([]);
        const others = await teammatesEntries(bot);
        expect(others.status, JSON.stringify(others.body)).toBe(403);
        expect(others.body.error.details).toEqual(refusal);

        expect(await peopleInReports(bot)).toEqual([bot.id]);
        expect(await whoWorkedMost(bot)).toMatchObject({ hours: 0, taskCount: 0, people: [] });
      },
    );

    test('all: the same reads have everyone’s hours', async () => {
      const bot = await botWith('all');

      const others = await teammatesEntries(bot);
      expect(others.status, JSON.stringify(others.body)).toBe(200);
      expect(others.body.items.length).toBeGreaterThan(0);

      expect(await peopleInReports(bot)).toEqual(
        expect.arrayContaining([probe.id, teammate.id, outsider.id]),
      );
      const { people } = await whoWorkedMost(bot);
      expect(people.map((person: { name: string }) => person.name)).toEqual(
        expect.arrayContaining(['Sonda', 'Colega', 'Fora da equipe']),
      );
    });

    /** Every field of a task, sorted: one about its hours would have to be added on purpose. */
    const TASK_FIELDS = [
      'assignees',
      'boardId',
      'boardName',
      'canDelete',
      'canEdit',
      'canOpenBoard',
      'chain',
      'commentCount',
      'createdAt',
      'createdBy',
      'createdFrom',
      'description',
      'desiredDueAt',
      'desiredStartAt',
      'enteredStageAt',
      'estimateMinutes',
      'id',
      'isClosed',
      'isLocked',
      'isOngoing',
      'isUrgent',
      'number',
      'position',
      'projectId',
      'stageId',
      'stageName',
      'tags',
      'title',
      'typeId',
      'updatedAt',
      'version',
    ];
    test('a task itself says nothing of the hours worked on it, at any reach', async () => {
      for (const at of ['off', 'all'] as const) {
        const bot = await botWith(at);
        const task = await bot.read(`/tasks/${taskNumber}`);
        expect(task.status, JSON.stringify(task.body)).toBe(200);
        expect(Object.keys(task.body).sort()).toEqual(TASK_FIELDS);
      }
    });

    // Ver horas is for the hours of Eu › Jornada, the timesheet, the time reports and the hours the
    // history answers (Perguntar) count. Whoever sees a task, a board, its capacity, the Registro
    // or a summary reads the hours there, a bot like a person (owner, 2026-12-10).
    test('by decision, the hours on a task and on its board need no switch', async () => {
      const bot = await botWith('off');
      const onTask = await bot.read(`/tasks/${taskNumber}/time`);
      expect(onTask.body.people.map((person: { userId: string }) => person.userId)).toContain(
        teammate.id,
      );
      const onBoard = await bot.read(`/boards/${boardId}/time`);
      const card = onBoard.body.items.find(
        (item: { taskNumber: number }) => item.taskNumber === taskNumber,
      );
      expect(card.workedSeconds).toBe(onTask.body.workedSeconds);
      expect(card.workedSeconds).toBeGreaterThan(0);
    });
  });
});

// Pessoas: Editar and Desativar pessoas reach the team or everyone. Oneself counts as the team.
// Horários e calendário owns the company's holidays; a person's own calendar and schedule take it
// or Editar pessoas reaching that person.
describe('people × whose person', () => {
  /** Active, visible through the team board, and shares no team with the probe. */
  let outsider: TestUser;
  const editName = (userId: string) =>
    call(probeCookie, 'PATCH', `/users/${userId}`, { name: unique('Nome') });
  const deactivate = (userId: string, isActive: boolean) =>
    call(probeCookie, 'PATCH', `/users/${userId}`, { isActive });
  const week = () => asAdmin('GET', `/users/${teammate.id}/work-schedule`);

  beforeAll(async () => {
    outsider = await createTestUser(t.db, admin, { role: 'member', name: 'Fora da equipe' });
    await asAdmin('POST', `/boards/${boardId}/members`, { userId: outsider.id });
  });

  test('Editar pessoas at team: a teammate and oneself 200, a non-teammate 403 with the reach', async () => {
    await grantProbe(permissionKeyList, { 'people.edit': 'team' });
    expect((await editName(teammate.id)).status).toBe(200);
    expect((await editName(probe.id)).status).toBe(200);
    const refused = await editName(outsider.id);
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'people.edit', reach: 'team' });

    await grantProbe(permissionKeyList);
    expect((await editName(outsider.id)).status).toBe(200);
  });

  test('Desativar pessoas at team: a teammate 200, a non-teammate 403 with the reach', async () => {
    await grantProbe(permissionKeyList, { 'people.deactivate': 'team' });
    expect((await deactivate(teammate.id, false)).status).toBe(200);
    expect((await deactivate(teammate.id, true)).status).toBe(200);
    const refused = await deactivate(outsider.id, false);
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'people.deactivate', reach: 'team' });

    await grantProbe(permissionKeyList);
    expect((await deactivate(outsider.id, false)).status).toBe(200);
    expect((await deactivate(outsider.id, true)).status).toBe(200);
  });

  test('the company calendar asks Horários e calendário, not Editar pessoas', async () => {
    const holiday = () => ({ name: unique('Feriado'), holidayOn: '2031-05-01' });
    await grantProbe(['people.edit']);
    const refused = await call(probeCookie, 'POST', '/holidays', holiday());
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'lists.schedules_and_calendar' });

    await grantProbe(['lists.schedules_and_calendar']);
    const created = await call(probeCookie, 'POST', '/holidays', holiday());
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const changed = await call(probeCookie, 'PATCH', `/holidays/${created.body.id}`, {
      name: unique('Outro'),
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect((await call(probeCookie, 'DELETE', `/holidays/${created.body.id}`)).status).toBe(204);
  });

  test('a person’s schedule, time off and holidays take either switch; neither is 403', async () => {
    const schedule = await week();
    const put = () =>
      call(probeCookie, 'PUT', `/users/${outsider.id}/work-schedule`, { days: schedule.days });
    const holiday = () =>
      call(probeCookie, 'POST', '/holidays', {
        name: unique('Folga'),
        holidayOn: '2031-06-02',
        userId: outsider.id,
      });

    await grantProbe(['people.edit']);
    expect((await put()).status).toBe(200);
    const byEdit = await holiday();
    expect(byEdit.status, JSON.stringify(byEdit.body)).toBe(201);
    await call(probeCookie, 'DELETE', `/holidays/${byEdit.body.id}`);

    await grantProbe(['lists.schedules_and_calendar']);
    expect((await put()).status).toBe(200);
    const byCalendar = await holiday();
    expect(byCalendar.status, JSON.stringify(byCalendar.body)).toBe(201);
    await call(probeCookie, 'DELETE', `/holidays/${byCalendar.body.id}`);

    await grantProbe([]);
    const refused = await put();
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'people.edit' });
  });

  test('a person’s schedule at Editar pessoas for the team: beyond it needs Horários e calendário', async () => {
    const schedule = await week();
    const putFor = (userId: string) =>
      call(probeCookie, 'PUT', `/users/${userId}/work-schedule`, { days: schedule.days });

    await grantProbe(['people.edit'], { 'people.edit': 'team' });
    expect((await putFor(teammate.id)).status).toBe(200);
    const refused = await putFor(outsider.id);
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'people.edit', reach: 'team' });

    await grantProbe(['people.edit', 'lists.schedules_and_calendar'], { 'people.edit': 'team' });
    expect((await putFor(outsider.id)).status).toBe(200);
  });
});

// A service token with `write:all` keeps the lists it always had, never the calendar: holidays asked
// Editar pessoas before Horários e calendário existed, which no token has.
describe('a service token × the calendar and the lists', () => {
  let token: string;
  const asToken = async (
    method: 'POST' | 'PATCH' | 'DELETE',
    path: string,
    payload?: object,
  ): Promise<Reply> => {
    const res = await app.inject({
      method,
      url: `/api/v1${path}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload === undefined ? {} : { payload }),
    });
    return { status: res.statusCode, body: res.body === '' ? null : res.json() };
  };
  const companyHoliday = () =>
    asAdmin('POST', '/holidays', { name: unique('Feriado'), holidayOn: '2032-05-03' });

  beforeAll(async () => {
    const created = await asAdmin('POST', '/api-tokens', {
      kind: 'service',
      name: 'Integração',
      scopes: ['read:all', 'write:all'],
    });
    token = created.token;
  });

  const requests: { change: string; request: () => Promise<Reply>; missing: PermissionKey }[] = [
    {
      change: 'adding a company holiday',
      request: () => asToken('POST', '/holidays', { name: 'Feriado', holidayOn: '2032-05-04' }),
      missing: 'lists.schedules_and_calendar',
    },
    {
      change: 'importing company holidays',
      request: () =>
        asToken('POST', '/holidays/import', {
          items: [{ name: 'Feriado', holidayOn: '2032-05-05' }],
        }),
      missing: 'lists.schedules_and_calendar',
    },
    {
      change: 'changing a company holiday',
      request: async () =>
        asToken('PATCH', `/holidays/${(await companyHoliday()).id}`, { name: 'Outro' }),
      missing: 'lists.schedules_and_calendar',
    },
    {
      change: 'removing a company holiday',
      request: async () => asToken('DELETE', `/holidays/${(await companyHoliday()).id}`),
      missing: 'lists.schedules_and_calendar',
    },
    {
      change: 'adding a person’s holiday',
      request: () =>
        asToken('POST', '/holidays', {
          name: 'Folga',
          holidayOn: '2032-05-06',
          userId: teammate.id,
        }),
      missing: 'people.edit',
    },
  ];

  test.each(requests)('$change: 403', async ({ request, missing }) => {
    const refused = await request();
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: missing });
  });

  test('Motivos de justificativa stays with it, like the other lists', async () => {
    const created = await asToken('POST', '/justification-reasons', { name: unique('Motivo') });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
  });
});

// Every reach of every switch that has reaches, one row each (`reachRows`, checked against
// `REACHES` above). Each row is tried as the probe holds the switch at that reach and every other
// switch at its widest: a request inside the reach goes through, one outside it is a 403 naming the
// switch and the reach. The rows' people are made fresh and the rows run last, so the team they
// join changes nothing for the tests before.

/** A board the probe sees through the team, and administers or not. */
async function teamBoardOf(probeIsAdmin: boolean): Promise<string> {
  const board = await asAdmin('POST', '/boards', { name: unique('Quadro'), teamIds: [teamId] });
  if (probeIsAdmin) {
    await asAdmin('POST', `/boards/${board.id}/members`, { userId: probe.id, isAdmin: true });
  }
  return board.id;
}

/** A new active person the probe sees on the team board, in the probe's team or in none. */
async function newPerson(inProbeTeam: boolean): Promise<TestUser> {
  const person = await createTestUser(t.db, admin, { role: 'member', name: unique('Pessoa') });
  await asAdmin('POST', `/boards/${boardId}/members`, { userId: person.id });
  if (inProbeTeam) await asAdmin('POST', `/teams/${teamId}/members`, { userId: person.id });
  return person;
}

/** The request each board line makes on a board. */
const boardRequests: Record<string, (board: string) => Promise<Action>> = {
  'boards.edit_settings': async (board) => {
    const team = await asAdmin('POST', '/teams', { name: unique('Equipe') });
    return { method: 'POST', path: `/boards/${board}/teams`, payload: { teamId: team.id } };
  },
  'boards.edit_stages': async (board) => ({
    method: 'POST',
    path: `/boards/${board}/stages`,
    payload: { name: unique('Etapa') },
  }),
  'boards.manage_members': async (board) => ({
    method: 'POST',
    path: `/boards/${board}/members`,
    payload: { userId: (await newPerson(false)).id },
  }),
  'boards.manage_rules': async (board) => ({
    method: 'PUT',
    path: `/boards/${board}/chain-rules`,
    payload: { rules: [] },
  }),
  'boards.archive': async (board) => ({ method: 'DELETE', path: `/boards/${board}` }),
};

const boardRows: ReachRow[] = Object.keys(boardRequests).flatMap((permission) => [
  {
    permission: permission as PermissionKey,
    reach: 'administered' as const,
    inside: async () => boardRequests[permission]!(await teamBoardOf(true)),
    outside: async () => boardRequests[permission]!(await teamBoardOf(false)),
  },
  {
    permission: permission as PermissionKey,
    reach: 'all' as const,
    inside: async () => boardRequests[permission]!(await teamBoardOf(false)),
  },
]);

/** What `tasks.edit` and `tasks.delete` do to a task, by whose it is (the reach's widest first). */
const taskRequests: Record<'tasks.edit' | 'tasks.delete', (number: number) => Action> = {
  'tasks.edit': (number) => ({
    method: 'PATCH',
    path: `/tasks/${number}`,
    payload: { title: unique('Alcance') },
  }),
  'tasks.delete': (number) => ({ method: 'DELETE', path: `/tasks/${number}` }),
};

const taskRows: ReachRow[] = (['tasks.edit', 'tasks.delete'] as const).flatMap((permission) => [
  {
    permission,
    reach: 'own' as const,
    inside: async () => taskRequests[permission](await taskOf('own')),
    outside: async () => taskRequests[permission](await taskOf('team')),
  },
  {
    permission,
    reach: 'team' as const,
    inside: async () => taskRequests[permission](await taskOf('team')),
    outside: async () => taskRequests[permission](await taskOf('other')),
  },
  {
    permission,
    reach: 'all' as const,
    inside: async () => taskRequests[permission](await taskOf('other')),
  },
]);

/** Putting a person on someone else's task: Atribuir asks about the person, not the task. */
const assignTo = async (person: { id: string }): Promise<Action> => ({
  method: 'PATCH',
  path: `/tasks/${await adminTask()}`,
  payload: { assigneeIds: [person.id] },
});

const assignRows: ReachRow[] = [
  {
    permission: 'tasks.assign',
    reach: 'own',
    inside: () => assignTo(probe),
    outside: async () => assignTo(teammate),
  },
  {
    permission: 'tasks.assign',
    reach: 'team',
    inside: () => assignTo(teammate),
    outside: async () => assignTo(await newPerson(false)),
  },
  {
    permission: 'tasks.assign',
    reach: 'all',
    inside: async () => assignTo(await newPerson(false)),
  },
];

const seeHoursOf = (person: { id: string }): Action => ({
  method: 'GET',
  path: `/time-entries?userId=${person.id}&from=2026-11-01&to=2026-11-30`,
});

const personRequests: Record<'people.edit' | 'people.deactivate', (id: string) => Action> = {
  'people.edit': (id) => ({
    method: 'PATCH',
    path: `/users/${id}`,
    payload: { name: unique('Nome') },
  }),
  'people.deactivate': (id) => ({
    method: 'PATCH',
    path: `/users/${id}`,
    payload: { isActive: false },
  }),
};

const personRows: ReachRow[] = (['people.edit', 'people.deactivate'] as const).flatMap(
  (permission) => [
    {
      permission,
      reach: 'team' as const,
      inside: async () => personRequests[permission]((await newPerson(true)).id),
      outside: async () => personRequests[permission]((await newPerson(false)).id),
    },
    {
      permission,
      reach: 'all' as const,
      inside: async () => personRequests[permission]((await newPerson(false)).id),
    },
  ],
);

const reachRows: ReachRow[] = [
  ...boardRows,
  ...taskRows,
  ...assignRows,
  {
    permission: 'time.see_others',
    reach: 'team',
    inside: async () => seeHoursOf(await newPerson(true)),
    outside: async () => seeHoursOf(await newPerson(false)),
  },
  {
    permission: 'time.see_others',
    reach: 'all',
    inside: async () => seeHoursOf(await newPerson(false)),
  },
  ...personRows,
];

describe.each(reachRows)('$permission at $reach', ({ permission, reach, inside, outside }) => {
  test('inside the reach: allowed', async () => {
    await grantProbe(permissionKeyList, { [permission]: reach });
    const { method, path, payload } = await inside();
    const res = await call(probeCookie, method, path, payload);
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  });

  test.skipIf(outside === undefined)(
    'outside the reach: 403 naming the switch and the reach',
    async () => {
      await grantProbe(permissionKeyList, { [permission]: reach });
      const { method, path, payload } = await outside!();
      const res = await call(probeCookie, method, path, payload);
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error.details).toEqual({ permission, reach });
    },
  );
});
