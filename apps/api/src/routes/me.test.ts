import { boardMembers, events, users, type Db } from '@rr/db';
import {
  DEFAULT_GRANTS,
  MAX_CARD_FIELD_BOARDS,
  MAX_TASK_TABS,
  newId,
  normalisePreferences,
  permissionKeyList,
} from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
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
let db: Db;
let admin: TestUser;
let otherAdmin: TestUser;
const cookies = {} as Record<'admin' | 'otherAdmin', string>;
/** Every task belongs to a project: one per company. */
let projectId: string;
let otherProjectId: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  ({ admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' }));
  cookies.admin = await loginAs(app, admin);
  cookies.otherAdmin = await loginAs(app, otherAdmin);
  projectId = await createTestProject(db, admin);
  otherProjectId = await createTestProject(db, otherAdmin);
});

afterAll(async () => {
  await t.close();
});

type Reply = { status: number; body: any };

async function call(
  cookie: string | null,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: cookie === null ? {} : { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

/** A fresh manager of the first company (managers may create boards), logged in. */
async function newManager(): Promise<{ user: TestUser; cookie: string }> {
  const user = await createTestUser(db, admin, { role: 'manager' });
  return { user, cookie: await loginAs(app, user) };
}

/** A board made by `cookie`'s owner (a member of it), with one task on it. */
async function boardWithTask(cookie: string, name: string): Promise<{ board: any; task: any }> {
  const board = await call(cookie, 'POST', '/boards', { name });
  expect(board.status).toBe(201);
  const task = await call(cookie, 'POST', '/tasks', {
    boardId: board.body.id,
    projectId: cookie === cookies.otherAdmin ? otherProjectId : projectId,
    title: name,
  });
  expect(task.status).toBe(201);
  return { board: board.body, task: task.body };
}

async function me(cookie: string): Promise<any> {
  const res = await call(cookie, 'GET', '/auth/me');
  expect(res.status).toBe(200);
  return res.body;
}

describe('preferences', () => {
  test('me includes default preferences', async () => {
    const { user, cookie } = await newManager();
    expect(await me(cookie)).toEqual({
      id: user.id,
      name: user.name,
      username: user.username,
      email: user.email,
      mustChangePassword: false,
      backupProblem: null,
      role: 'manager',
      sharedTabs: [],
      profile: {
        id: expect.any(String),
        name: 'Gestor',
        isAdministrator: false,
        permissions: permissionKeyList.filter((key) =>
          DEFAULT_GRANTS.manager.some((grant) => grant.key === key),
        ),
        // Stored without a reach, so at their widest.
        reaches: {
          'boards.edit_settings': 'administered',
          'boards.edit_stages': 'administered',
          'boards.manage_members': 'administered',
          'boards.manage_rules': 'administered',
          'tasks.edit': 'all',
          'tasks.assign': 'all',
          'tasks.delete': 'all',
          'time.see_others': 'all',
        },
      },
      preferences: {
        theme: 'dark',
        boardId: null,
        taskTabs: [],
        openDoneStages: [],
        onlyMyTasks: false,
        systemNotifications: false,
        hiddenCardFieldsByBoard: {},
        projectListColumns: null,
        clientListColumns: null,
        openTasksIn: 'goToTab',
        descriptionAutosaveMinutes: 5,
        priorityOnPlay: 'staysFirst',
        tabMiddleClick: 'closeTab',
        closeModalsOnOutsideClick: false,
        openScreensInTabs: false,
        screenTabs: [],
      },
      photoUrl: null,
      setupAccountExists: false,
      isSetupAccount: false,
    });
  });

  test('saves the theme', async () => {
    const { user, cookie } = await newManager();
    const res = await call(cookie, 'PATCH', '/me/preferences', { theme: 'light' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      theme: 'light',
      boardId: null,
      taskTabs: [],
      openDoneStages: [],
      onlyMyTasks: false,
      systemNotifications: false,
      hiddenCardFieldsByBoard: {},
      projectListColumns: null,
      clientListColumns: null,
      openTasksIn: 'goToTab',
      descriptionAutosaveMinutes: 5,
      priorityOnPlay: 'staysFirst',
      tabMiddleClick: 'closeTab',
      closeModalsOnOutsideClick: false,
      openScreensInTabs: false,
      screenTabs: [],
    });
    expect((await me(cookie)).preferences.theme).toBe('light');

    const rows = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')))
      .orderBy(asc(events.seq));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entityType: 'user',
      actorType: 'user',
      actorId: user.id,
      payload: { before: { theme: 'dark' }, after: { theme: 'light' } },
    });

    // The same value again changes nothing and writes no event.
    expect((await call(cookie, 'PATCH', '/me/preferences', { theme: 'light' })).status).toBe(200);
    const again = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(again).toHaveLength(1);
  });

  test('saves the board and task tabs in order', async () => {
    const { cookie } = await newManager();
    const a = await boardWithTask(cookie, 'Quadro A');
    const b = await boardWithTask(cookie, 'Quadro B');
    const res = await call(cookie, 'PATCH', '/me/preferences', {
      boardId: a.board.id,
      taskTabs: [b.task.number, a.task.number],
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      theme: 'dark',
      boardId: a.board.id,
      taskTabs: [b.task.number, a.task.number],
      openDoneStages: [],
      onlyMyTasks: false,
      systemNotifications: false,
      hiddenCardFieldsByBoard: {},
      projectListColumns: null,
      clientListColumns: null,
      openTasksIn: 'goToTab',
      descriptionAutosaveMinutes: 5,
      priorityOnPlay: 'staysFirst',
      tabMiddleClick: 'closeTab',
      closeModalsOnOutsideClick: false,
      openScreensInTabs: false,
      screenTabs: [],
    });
    expect((await me(cookie)).preferences).toEqual(res.body);

    // A later change of one field keeps the others.
    await call(cookie, 'PATCH', '/me/preferences', { theme: 'light' });
    expect((await me(cookie)).preferences).toEqual({ ...res.body, theme: 'light' });

    // Clearing the board.
    const cleared = await call(cookie, 'PATCH', '/me/preferences', { boardId: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.boardId).toBeNull();
  });

  test('saves whether a click on a task goes to its tab or stays on the screen', async () => {
    const { user, cookie } = await newManager();
    const res = await call(cookie, 'PATCH', '/me/preferences', { openTasksIn: 'stayHere' });
    expect(res.status).toBe(200);
    expect(res.body.openTasksIn).toBe('stayHere');
    expect((await me(cookie)).preferences.openTasksIn).toBe('stayHere');

    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({
      before: { openTasksIn: 'goToTab' },
      after: { openTasksIn: 'stayHere' },
    });

    const refused = await call(cookie, 'PATCH', '/me/preferences', { openTasksIn: 'popup' });
    expect(refused.status).toBe(400);
  });

  test('saves how often the description editor of the person saves by itself', async () => {
    const { user, cookie } = await newManager();
    expect((await me(cookie)).preferences.descriptionAutosaveMinutes).toBe(5);

    const res = await call(cookie, 'PATCH', '/me/preferences', { descriptionAutosaveMinutes: 10 });

    expect(res.status).toBe(200);
    expect(res.body.descriptionAutosaveMinutes).toBe(10);
    expect((await me(cookie)).preferences.descriptionAutosaveMinutes).toBe(10);
    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({
      before: { descriptionAutosaveMinutes: 5 },
      after: { descriptionAutosaveMinutes: 10 },
    });
    const onlyOnConcluir = await call(cookie, 'PATCH', '/me/preferences', {
      descriptionAutosaveMinutes: null,
    });
    expect(onlyOnConcluir.body.descriptionAutosaveMinutes).toBeNull();
    const refused = await call(cookie, 'PATCH', '/me/preferences', {
      descriptionAutosaveMinutes: 3,
    });
    expect(refused.status).toBe(400);
  });

  // Owner request 2026-12-10: a middle-button click on a task tab closes it, or opens it in a new
  // browser tab as it did before.
  test('saves what a middle-button click on a task tab does', async () => {
    const { user, cookie } = await newManager();
    expect((await me(cookie)).preferences.tabMiddleClick).toBe('closeTab');

    const res = await call(cookie, 'PATCH', '/me/preferences', {
      tabMiddleClick: 'openInBrowserTab',
    });

    expect(res.status).toBe(200);
    expect(res.body.tabMiddleClick).toBe('openInBrowserTab');
    expect((await me(cookie)).preferences.tabMiddleClick).toBe('openInBrowserTab');
    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({
      before: { tabMiddleClick: 'closeTab' },
      after: { tabMiddleClick: 'openInBrowserTab' },
    });
    const refused = await call(cookie, 'PATCH', '/me/preferences', { tabMiddleClick: 'nothing' });
    expect(refused.status).toBe(400);
  });

  // Owner request 2026-12-11: a click outside a modal closes it, off until the person turns it on.
  test('saves whether a click outside closes a modal, for that person alone', async () => {
    const { user, cookie } = await newManager();
    const colleague = await newManager();
    expect((await me(cookie)).preferences.closeModalsOnOutsideClick).toBe(false);

    const res = await call(cookie, 'PATCH', '/me/preferences', { closeModalsOnOutsideClick: true });

    expect(res.status).toBe(200);
    expect(res.body.closeModalsOnOutsideClick).toBe(true);
    expect((await me(cookie)).preferences.closeModalsOnOutsideClick).toBe(true);
    expect((await me(colleague.cookie)).preferences.closeModalsOnOutsideClick).toBe(false);
    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({
      before: { closeModalsOnOutsideClick: false },
      after: { closeModalsOnOutsideClick: true },
    });
    const refused = await call(cookie, 'PATCH', '/me/preferences', {
      closeModalsOnOutsideClick: 'sim',
    });
    expect(refused.status).toBe(400);
  });

  // Owner idea 2026-12-21: every screen the person opens also gets a tab, once they turn it on.
  test('saves the screen tabs and their switch, for that person alone', async () => {
    const { user, cookie } = await newManager();
    const colleague = await newManager();
    const screenTabs = ['/equipes', `/pessoas/${colleague.user.id}`];

    const res = await call(cookie, 'PATCH', '/me/preferences', {
      openScreensInTabs: true,
      screenTabs,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ openScreensInTabs: true, screenTabs });
    expect((await me(cookie)).preferences).toMatchObject({ openScreensInTabs: true, screenTabs });
    expect((await me(colleague.cookie)).preferences).toMatchObject({
      openScreensInTabs: false,
      screenTabs: [],
    });
    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({
      before: { openScreensInTabs: false, screenTabs: [] },
      after: { openScreensInTabs: true, screenTabs },
    });
    const refused = await call(cookie, 'PATCH', '/me/preferences', { screenTabs: ['equipes'] });
    expect(refused.status).toBe(400);
  });

  // The first version of the preference (2026-12-03) offered the task page or the task window.
  test('a former task opening choice that is stored reads as going to the tab', async () => {
    const { user, cookie } = await newManager();
    await db
      .update(users)
      .set({ preferences: { openTasksIn: 'window', theme: 'light' } })
      .where(eq(users.id, user.id));

    const { preferences } = await me(cookie);
    expect(preferences.openTasksIn).toBe('goToTab');
    expect(preferences.theme).toBe('light');
  });

  test('remembers which done columns the person opened (spec §27: they start collapsed)', async () => {
    const { user, cookie } = await newManager();
    const stageId = newId();
    const res = await call(cookie, 'PATCH', '/me/preferences', {
      openDoneStages: [stageId, stageId],
    });
    expect(res.status).toBe(200);
    expect(res.body.openDoneStages).toEqual([stageId]);
    expect((await me(cookie)).preferences.openDoneStages).toEqual([stageId]);

    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({
      before: { openDoneStages: [] },
      after: { openDoneStages: [stageId] },
    });

    const closed = await call(cookie, 'PATCH', '/me/preferences', { openDoneStages: [] });
    expect(closed.body.openDoneStages).toEqual([]);
  });

  test('remembers whether the board shows only the tasks the person is assigned to', async () => {
    const { user, cookie } = await newManager();
    const res = await call(cookie, 'PATCH', '/me/preferences', { onlyMyTasks: true });
    expect(res.status).toBe(200);
    expect(res.body.onlyMyTasks).toBe(true);
    expect((await me(cookie)).preferences.onlyMyTasks).toBe(true);

    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({ before: { onlyMyTasks: false }, after: { onlyMyTasks: true } });

    const bad = await call(cookie, 'PATCH', '/me/preferences', { onlyMyTasks: 'yes' });
    expect(bad.status).toBe(400);
  });

  test('remembers whether the person turned on notificações do sistema', async () => {
    const { user, cookie } = await newManager();
    const res = await call(cookie, 'PATCH', '/me/preferences', { systemNotifications: true });
    expect(res.status).toBe(200);
    expect(res.body.systemNotifications).toBe(true);
    expect((await me(cookie)).preferences.systemNotifications).toBe(true);

    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({
      before: { systemNotifications: false },
      after: { systemNotifications: true },
    });

    const bad = await call(cookie, 'PATCH', '/me/preferences', { systemNotifications: 'yes' });
    expect(bad.status).toBe(400);
  });

  test('remembers the columns chosen in the eye of Todos os projetos and Todos os clientes', async () => {
    const { cookie } = await newManager();
    const res = await call(cookie, 'PATCH', '/me/preferences', {
      clientListColumns: ['activity', 'totalTasks'],
      projectListColumns: ['client', 'client', 'daysLate'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.clientListColumns).toEqual(['activity', 'totalTasks']);
    // A column ticked twice is kept once.
    expect(res.body.projectListColumns).toEqual(['client', 'daysLate']);
    expect((await me(cookie)).preferences.clientListColumns).toEqual(['activity', 'totalTasks']);

    // Back to the list's own columns.
    const reset = await call(cookie, 'PATCH', '/me/preferences', { clientListColumns: null });
    expect(reset.body.clientListColumns).toBeNull();
    const bad = await call(cookie, 'PATCH', '/me/preferences', { clientListColumns: ['colour'] });
    expect(bad.status).toBe(400);
  });

  test('remembers the card fields hidden on each board, for that board only', async () => {
    const { user, cookie } = await newManager();
    const { board } = await boardWithTask(cookie, 'Quadro dos cards');
    const res = await call(cookie, 'PATCH', '/me/preferences', {
      hiddenCardFieldsByBoard: { [board.id]: ['project', 'tags'] },
    });
    expect(res.status).toBe(200);
    expect(res.body.hiddenCardFieldsByBoard).toEqual({ [board.id]: ['project', 'tags'] });
    expect((await me(cookie)).preferences.hiddenCardFieldsByBoard).toEqual({
      [board.id]: ['project', 'tags'],
    });

    const [row] = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, user.id), eq(events.type, 'user.preferences_updated')));
    expect(row?.payload).toEqual({
      before: { hiddenCardFieldsByBoard: {} },
      after: { hiddenCardFieldsByBoard: { [board.id]: ['project', 'tags'] } },
    });

    // Showing every field again leaves no entry for the board.
    const shown = await call(cookie, 'PATCH', '/me/preferences', {
      hiddenCardFieldsByBoard: { [board.id]: [] },
    });
    expect(shown.body.hiddenCardFieldsByBoard).toEqual({});

    const unknownField = await call(cookie, 'PATCH', '/me/preferences', {
      hiddenCardFieldsByBoard: { [board.id]: ['colour'] },
    });
    expect(unknownField.status).toBe(400);
  });

  test('keeps the hidden card fields of at most 50 boards', async () => {
    const byBoard = Object.fromEntries(
      Array.from({ length: MAX_CARD_FIELD_BOARDS + 1 }, () => [newId(), ['project']]),
    );
    const { cookie } = await newManager();
    const res = await call(cookie, 'PATCH', '/me/preferences', {
      hiddenCardFieldsByBoard: byBoard,
    });
    expect(res.status).toBe(400);
  });

  test('normalises duplicates and caps at 30', async () => {
    const raw = { taskTabs: [3, 1, 3, ...Array.from({ length: 40 }, (_, i) => i + 10)] };
    const prefs = normalisePreferences(raw);
    expect(prefs.taskTabs).toHaveLength(MAX_TASK_TABS);
    expect(new Set(prefs.taskTabs).size).toBe(prefs.taskTabs.length);
    expect(prefs.taskTabs.slice(0, 3)).toEqual([3, 1, 10]);
    expect(prefs.theme).toBe('dark');
    expect(prefs.boardId).toBeNull();

    // Anything unreadable gives the defaults, field by field.
    const defaults = {
      theme: 'dark',
      boardId: null,
      taskTabs: [],
      openDoneStages: [],
      onlyMyTasks: false,
      systemNotifications: false,
      hiddenCardFieldsByBoard: {},
      projectListColumns: null,
      clientListColumns: null,
      openTasksIn: 'goToTab',
      descriptionAutosaveMinutes: 5,
      priorityOnPlay: 'staysFirst',
      tabMiddleClick: 'closeTab',
      closeModalsOnOutsideClick: false,
      openScreensInTabs: false,
      screenTabs: [],
    };
    expect(normalisePreferences(null)).toEqual(defaults);
    expect(normalisePreferences('x')).toEqual(defaults);
    expect(normalisePreferences({ theme: 'blue', taskTabs: [1, -2] })).toEqual(defaults);
    expect(normalisePreferences({ theme: 'light', taskTabs: 'x' })).toEqual({
      ...defaults,
      theme: 'light',
    });

    // Through the API: duplicates are dropped before saving.
    const { cookie } = await newManager();
    const { task } = await boardWithTask(cookie, 'Quadro D');
    const res = await call(cookie, 'PATCH', '/me/preferences', {
      taskTabs: [task.number, task.number],
    });
    expect(res.status).toBe(200);
    expect(res.body.taskTabs).toEqual([task.number]);
  });

  test('drops tabs the user can no longer see', async () => {
    const { user, cookie } = await newManager();
    const kept = await boardWithTask(cookie, 'Fica');
    const lost = await boardWithTask(cookie, 'Sai');
    const saved = await call(cookie, 'PATCH', '/me/preferences', {
      boardId: lost.board.id,
      taskTabs: [lost.task.number, kept.task.number],
    });
    expect(saved.status).toBe(200);

    // The user leaves the board (no command for that yet: the row goes directly).
    await db
      .delete(boardMembers)
      .where(and(eq(boardMembers.boardId, lost.board.id), eq(boardMembers.userId, user.id)));

    expect((await me(cookie)).preferences).toEqual({
      theme: 'dark',
      boardId: null,
      taskTabs: [kept.task.number],
      openDoneStages: [],
      onlyMyTasks: false,
      systemNotifications: false,
      hiddenCardFieldsByBoard: {},
      projectListColumns: null,
      clientListColumns: null,
      openTasksIn: 'goToTab',
      descriptionAutosaveMinutes: 5,
      priorityOnPlay: 'staysFirst',
      tabMiddleClick: 'closeTab',
      closeModalsOnOutsideClick: false,
      openScreensInTabs: false,
      screenTabs: [],
    });
    // Task numbers that never existed are dropped too.
    await call(cookie, 'PATCH', '/me/preferences', { taskTabs: [999_999, kept.task.number] });
    expect((await me(cookie)).preferences.taskTabs).toEqual([kept.task.number]);
  });

  test('rejects a board the user cannot see', async () => {
    const { board } = await boardWithTask(cookies.otherAdmin, 'De outra empresa');
    const res = await call(cookies.admin, 'PATCH', '/me/preferences', { boardId: board.id });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
    const [row] = await db.select().from(users).where(eq(users.id, admin.id));
    expect(row!.preferences).toBeNull();
  });

  test('rejects bad input', async () => {
    const tooMany = Array.from({ length: MAX_TASK_TABS + 1 }, (_, i) => i + 1);
    for (const body of [
      {},
      { theme: 'blue' },
      { taskTabs: tooMany },
      { taskTabs: [0] },
      { other: 1 },
    ]) {
      const res = await call(cookies.admin, 'PATCH', '/me/preferences', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  test('requires a session', async () => {
    expect((await call(null, 'PATCH', '/me/preferences', { theme: 'light' })).status).toBe(401);
    expect((await call(null, 'PATCH', '/me/preferences', {})).status).toBe(401);
  });
});

describe('the API document', () => {
  test('lists PATCH /me/preferences', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/me/preferences'] ?? {})).toEqual(['patch']);
    const me = doc.paths['/api/v1/auth/me'].get.responses['200'].content['application/json'];
    expect(me.schema.properties).toHaveProperty('preferences');
  });
});
