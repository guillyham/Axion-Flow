// The Runrun.it import, entity by entity, against the fake API (fake-runrunit.ts) and a real
// test database. Also the importer idempotency/resume suite CLAUDE.md asks for: a second run
// changes nothing, a stopped run continues where it stopped, and a 429 stops everything.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  boardMembers,
  boards,
  boardStages,
  clients,
  events,
  externalRefs,
  permissionProfiles,
  projects,
  taskAssignees,
  taskComments,
  taskCounters,
  tags,
  tasks,
  taskTags,
  teamMembers,
  teams,
  timeEntries,
  users,
  type Db,
} from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { newId } from '@rr/shared';
import { createTestDb } from '@rr/db/testing';
import { and, asc, eq } from 'drizzle-orm';
import { executeCommand } from '../commands/bus.js';
import { deleteTask } from '../commands/task-delete.js';
import { actorFor, createTestUser, seedCompany, type TestUser } from '../test/helpers.js';
import { fakeSource, fixture, type FakeOptions } from './fake-runrunit.js';
import { importFromRunrunit } from './runrunit-import.js';
import { RunrunitRateLimitError } from './runrunit-client.js';
import { importFilesIn } from './test-import-files.js';

let db: Db;
let drop: () => Promise<void>;
let companyId: string;
let admin: TestUser;
// The response cache and the progress file of each test's import.
const importDir = useTempDir('runrunit');
const filesDir = useTempDir('files');
let dir: string;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({
    company: { id: companyId },
    admin,
  } = await seedCompany(db));
  dir = importDir.path;
});

afterEach(async () => {
  await drop();
});

/** One import run on the fake API, with the cache and progress in `dir`. */
async function runImport(
  options: FakeOptions & { refresh?: boolean; only?: string[]; boards?: string[] } = {},
) {
  const { source, progress, requests } = await fakeSource(dir, options);
  const lines: string[] = [];
  const results = await importFromRunrunit({
    db,
    source,
    progress,
    companyId,
    only: options.only,
    boards: options.boards,
    log: (line) => lines.push(line),
    files: importFilesIn(filesDir.path),
  });
  return { results, requests, lines, source };
}

/** Our id of the row imported from Runrun.it's `externalId`. */
async function ourId(entityType: string, externalId: string | number): Promise<string> {
  const [ref] = await db
    .select({ internalId: externalRefs.internalId })
    .from(externalRefs)
    .where(
      and(
        eq(externalRefs.companyId, companyId),
        eq(externalRefs.entityType, entityType),
        eq(externalRefs.externalId, String(externalId)),
      ),
    );
  if (!ref) throw new Error(`No ${entityType} imported from ${externalId}`);
  return ref.internalId;
}

const importerEvents = () =>
  db
    .select()
    .from(events)
    .where(and(eq(events.companyId, companyId), eq(events.actorType, 'importer')))
    .orderBy(asc(events.seq));

/** The id of the company's built-in permission profile for `role`. */
async function builtInProfile(role: 'admin' | 'manager' | 'member' | 'guest'): Promise<string> {
  const [profile] = await db
    .select({ id: permissionProfiles.id })
    .from(permissionProfiles)
    .where(
      and(eq(permissionProfiles.companyId, companyId), eq(permissionProfiles.builtInRole, role)),
    );
  return profile!.id;
}

/** The saved GET /tasks record of Runrun.it task `id`, to vary in a test. */
function taskFixture(id: number): Record<string, unknown> {
  const all = fixture<Record<string, unknown>[]>('tasks');
  return { ...all.find((task) => task.id === id)! };
}

/** Everything the import writes, to compare two runs. */
async function snapshot() {
  return {
    users: await db.select().from(users).orderBy(asc(users.id)),
    teams: await db.select().from(teams).orderBy(asc(teams.id)),
    teamMembers: await db.select().from(teamMembers).orderBy(asc(teamMembers.userId)),
    clients: await db.select().from(clients).orderBy(asc(clients.id)),
    projects: await db.select().from(projects).orderBy(asc(projects.id)),
    boards: await db.select().from(boards).orderBy(asc(boards.id)),
    boardMembers: await db.select().from(boardMembers).orderBy(asc(boardMembers.userId)),
    stages: await db.select().from(boardStages).orderBy(asc(boardStages.id)),
    tasks: await db.select().from(tasks).orderBy(asc(tasks.id)),
    assignees: await db.select().from(taskAssignees).orderBy(asc(taskAssignees.userId)),
    comments: await db.select().from(taskComments).orderBy(asc(taskComments.id)),
    time: await db.select().from(timeEntries).orderBy(asc(timeEntries.id)),
    tags: await db.select().from(tags).orderBy(asc(tags.id)),
    taskTags: await db.select().from(taskTags).orderBy(asc(taskTags.taskId), asc(taskTags.tagId)),
    refs: await db.select().from(externalRefs).orderBy(asc(externalRefs.id)),
  };
}

describe('mapping, entity by entity', () => {
  test('people come in without a password, with their role from Runrun.it', async () => {
    await runImport({ only: ['users'] });

    const ana = await db
      .select()
      .from(users)
      .where(eq(users.id, await ourId('user', 'ana-souza')));
    expect(ana[0]).toMatchObject({
      name: 'Ana Souza',
      username: 'ana',
      email: 'ana.souza@example.com',
      role: 'admin',
      passwordHash: null,
      isActive: true,
      locale: 'pt-BR',
    });
    const [bruno] = await db
      .select()
      .from(users)
      .where(eq(users.id, await ourId('user', 'bruno-lima')));
    expect(bruno!.role).toBe('manager');
    const [carla] = await db
      .select()
      .from(users)
      .where(eq(users.id, await ourId('user', 'carla-dias--2')));
    expect(carla!.role).toBe('member');
  });

  test('someone already here with the same email is linked, keeping their role and password', async () => {
    const carla = await createTestUser(db, admin, { role: 'admin', email: 'carla@example.com' });

    await runImport({ only: ['users'] });

    expect(await ourId('user', 'carla-dias--2')).toBe(carla.id);
    const [row] = await db.select().from(users).where(eq(users.id, carla.id));
    expect(row!.role).toBe('admin');
    expect(row!.passwordHash).not.toBeNull();
    expect(await db.select().from(users).where(eq(users.email, 'carla@example.com'))).toHaveLength(
      1,
    );
  });

  test('teams get their imported members, the leader as manager', async () => {
    await runImport({ only: ['users', 'teams'] });

    const productId = await ourId('team', 425199);
    const members = await db.select().from(teamMembers).where(eq(teamMembers.teamId, productId));
    expect(members).toHaveLength(2);
    expect(members.find((m) => m.isManager)!.userId).toBe(await ourId('user', 'bruno-lima'));
    // Somebody who was not imported is left out.
    const support = await ourId('team', 148472);
    expect(await db.select().from(teamMembers).where(eq(teamMembers.teamId, support))).toEqual([
      expect.objectContaining({ userId: await ourId('user', 'ana-souza'), isManager: false }),
    ]);
  });

  test('a hidden client is inactive, a closed project closed, a project without its client skipped', async () => {
    const { results } = await runImport({ only: ['clients', 'projects'] });

    const [old] = await db
      .select()
      .from(clients)
      .where(eq(clients.id, await ourId('client', 544200)));
    expect(old).toMatchObject({ name: 'Cliente Antigo', isActive: false });
    const [closed] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, await ourId('project', 4068700)));
    expect(closed).toMatchObject({
      isClosed: true,
      clientId: await ourId('client', 544200),
      closedAt: new Date('2026-03-25T12:03:30.000Z'),
      isVisibleToEveryone: false,
    });
    expect(results.projects).toMatchObject({ created: 2, skipped: 1 });
    expect(results.projects!.problems).toEqual(['project 4068800: client 999999 not imported']);
  });

  test('a client keeps its Runrun.it code, and one without a code has none', async () => {
    await runImport({ only: ['clients'] });

    const [general] = await db
      .select()
      .from(clients)
      .where(eq(clients.id, await ourId('client', 544138)));
    const [old] = await db
      .select()
      .from(clients)
      .where(eq(clients.id, await ourId('client', 544200)));
    expect(general).toMatchObject({ name: 'Geral', code: '2253' });
    expect(old).toMatchObject({ code: null });
  });

  test('a project keeps its Runrun.it dates, as days of the company', async () => {
    await runImport({ only: ['clients', 'projects'] });

    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, await ourId('project', 4068617)));
    expect(project).toMatchObject({
      startsOn: '2026-01-12',
      desiredDueOn: '2026-02-27',
      closedAt: null,
      isVisibleToEveryone: true,
      createdAt: new Date('2026-01-10T12:00:00.000Z'),
    });
  });

  test('a board keeps its fixed Backlog for Runrun.it’s, then its stages in order with their time behaviour', async () => {
    await runImport({ only: ['boards'] });

    const boardId = await ourId('board', 288400);
    const stages = await db
      .select()
      .from(boardStages)
      .where(eq(boardStages.boardId, boardId))
      .orderBy(asc(boardStages.position));
    expect(stages.map((s) => [s.name, s.timeBehaviour, s.isAborted, s.isFixed])).toEqual([
      ['Backlog', 'not_counting', false, true],
      ['Trabalhando', 'counting', false, false],
      ['Pausada', 'paused', false, false],
      ['Refazer/Corrigir (não passou nos testes)', 'counting', false, false],
      ['Entregue', 'done', false, false],
      ['Abortada', 'done', true, false],
    ]);
    expect(await ourId('board_stage', 1125850)).toBe(stages[0]!.id);
  });

  test('tasks keep their Runrun.it number, stage, type, project, dates, urgency and assignees', async () => {
    const { results } = await runImport({
      only: ['users', 'clients', 'projects', 'task-types', 'boards', 'tasks'],
    });

    const [task] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    expect(task).toMatchObject({
      title: 'Elaborar changelog',
      boardId: await ourId('board', 288400),
      stageId: await ourId('board_stage', 1125851),
      projectId: await ourId('project', 4068617),
      typeId: await ourId('task_type', 100001),
      createdBy: await ourId('user', 'bruno-lima'),
      isUrgent: true,
      isClosed: false,
      description: null,
      desiredDueAt: new Date('2026-12-05T12:00:00.000Z'),
      desiredStartAt: new Date('2026-12-01T11:00:00.000Z'),
      createdAt: new Date('2026-11-11T13:26:49.000Z'),
    });
    // Paula left Runrun.it, so GET /users does not list her: she comes in as a former person.
    const assigned = await db
      .select()
      .from(taskAssignees)
      .where(eq(taskAssignees.taskId, task!.id))
      .orderBy(asc(taskAssignees.position));
    expect(assigned.map((a) => a.userId)).toEqual([
      await ourId('user', 'carla-dias--2'),
      await ourId('user', 'pessoa-fora-do-import'),
    ]);

    const [closed] = await db.select().from(tasks).where(eq(tasks.number, 63950));
    expect(closed).toMatchObject({ isClosed: true, stageId: await ourId('board_stage', 1125854) });
    expect(results.tasks!.problems).toEqual(['task 64100: board 777777 not imported']);
  });

  test('on_going becomes an ongoing task without an estimate; an estimate comes in whole minutes', async () => {
    // The saved fixtures have no `on_going`, like the tasks that lack it in the cache.
    const [closed, changelog] = fixture<Record<string, unknown>[]>('tasks');
    const records = [
      // About 9,100 tasks of the real cache: ongoing, no estimate.
      { ...closed, on_going: true, current_estimate_seconds: null },
      // About 7,400: not ongoing, with an estimate (90 min 30 s rounds to 91 min).
      { ...changelog, on_going: false, current_estimate_seconds: 5430 },
      // About 3,500 have no on_going at all and no estimate: not ongoing, no estimate.
      { ...changelog, id: 64069, current_estimate_seconds: null },
      // A few have an estimate of zero: no estimate either.
      { ...changelog, id: 64070, on_going: true, current_estimate_seconds: 0 },
    ];

    await runImport({ only: ['users', 'boards', 'tasks'], lists: { tasks: records } });

    const imported = await db
      .select({
        number: tasks.number,
        isOngoing: tasks.isOngoing,
        estimateMinutes: tasks.estimateMinutes,
      })
      .from(tasks)
      .orderBy(asc(tasks.number));
    expect(imported).toEqual([
      { number: 63950, isOngoing: true, estimateMinutes: null },
      { number: 64068, isOngoing: false, estimateMinutes: 91 },
      { number: 64069, isOngoing: false, estimateMinutes: null },
      { number: 64070, isOngoing: true, estimateMinutes: null },
    ]);
  });

  test('an estimate changed in Runrun.it is changed here on a refresh, with its event', async () => {
    const [, changelog] = fixture<Record<string, unknown>[]>('tasks');
    const estimated = { ...changelog, on_going: false, current_estimate_seconds: 3600 };
    await runImport({ only: ['users', 'boards', 'tasks'], lists: { tasks: [estimated] } });

    const ongoing = { ...estimated, on_going: true, current_estimate_seconds: null };
    await runImport({
      only: ['tasks'],
      refresh: true,
      lists: { tasks: [ongoing] },
    });

    const [task] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    expect(task).toMatchObject({ isOngoing: true, estimateMinutes: null });
    const last = (await importerEvents()).filter((event) => event.entityId === task!.id).at(-1);
    expect(last!.payload).toMatchObject({
      before: { estimateMinutes: 60, isOngoing: false },
      after: { estimateMinutes: null, isOngoing: true },
    });
  });

  test("a task keeps Runrun.it's start and close dates, for the sprint charts", async () => {
    const [closed, changelog] = fixture<Record<string, unknown>[]>('tasks');
    const started = { ...closed, start_date: '2026-11-03T08:40:00-03:00' };

    await runImport({ only: ['users', 'boards', 'tasks'], lists: { tasks: [started, changelog] } });

    const [delivered] = await db.select().from(tasks).where(eq(tasks.number, 63950));
    expect(delivered).toMatchObject({
      runrunitStartedAt: new Date('2026-11-03T11:40:00.000Z'),
      runrunitClosedAt: new Date('2026-11-20T20:00:00.000Z'),
    });
    const [open] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    expect(open).toMatchObject({ runrunitStartedAt: null, runrunitClosedAt: null });
  });

  test('a task imported before those dates were kept gets them on the next run, with its event', async () => {
    const [closed] = fixture<Record<string, unknown>[]>('tasks');
    await runImport({ only: ['users', 'boards', 'tasks'], lists: { tasks: [closed] } });
    // As the tasks imported before migration 0036 are: no Runrun.it dates.
    await db.update(tasks).set({ runrunitStartedAt: null, runrunitClosedAt: null });

    await runImport({ only: ['tasks'], lists: { tasks: [closed] } });

    const [task] = await db.select().from(tasks).where(eq(tasks.number, 63950));
    expect(task!.runrunitClosedAt).toEqual(new Date('2026-11-20T20:00:00.000Z'));
    const last = (await importerEvents()).filter((event) => event.entityId === task!.id).at(-1);
    expect(last!.payload).toMatchObject({
      before: { runrunitClosedAt: null },
      after: { runrunitClosedAt: '2026-11-20T20:00:00.000Z' },
    });
  });

  test('assignees and creators become members of the board, so they see it', async () => {
    await runImport({ only: ['users', 'boards', 'tasks'] });

    const members = await db
      .select({ userId: boardMembers.userId, isAdmin: boardMembers.isAdmin })
      .from(boardMembers)
      .where(eq(boardMembers.boardId, await ourId('board', 288400)));
    const expected = await Promise.all(
      ['ana-souza', 'bruno-lima', 'carla-dias--2', 'pessoa-fora-do-import'].map((id) =>
        ourId('user', id),
      ),
    );
    expect(members.map((m) => m.userId).sort()).toEqual(expected.sort());
    expect(members.every((m) => !m.isAdmin)).toBe(true);
  });

  test('new tasks here are numbered after the highest imported one', async () => {
    await runImport({ only: ['boards', 'tasks'] });

    const [counter] = await db
      .select()
      .from(taskCounters)
      .where(eq(taskCounters.companyId, companyId));
    expect(counter!.lastNumber).toBe(64100);
  });

  test('the description comes from GET /tasks/:id/description, as clean HTML', async () => {
    const { requests } = await runImport({ only: ['boards', 'tasks', 'task-details'] });

    const [task] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    expect(task!.description).toBe(
      '<p>Listar as mudanças da <strong>build 2</strong>:</p>' +
        '<ul><li>login</li><li>relatórios &amp; gráficos</li></ul>',
    );
    // Newest task first, one request each.
    expect(requests.filter((path) => path.startsWith('/tasks/'))).toEqual([
      '/tasks/64068/description',
      '/tasks/63950/description',
    ]);
  });

  // Regression: a --refresh of Sprint 161 stopped at the first task Runrun.it answered 404 for
  // (deleted or hidden after the task list was read), leaving the rest of the board unread.
  test('a task Runrun.it no longer has is skipped with a note, and the others are still read', async () => {
    const { requests, results, lines } = await runImport({
      only: ['boards', 'tasks', 'task-details'],
      notFound: ['/tasks/64068/description'],
    });

    expect(requests).toContain('/tasks/63950/description');
    expect(results['task-details']).toMatchObject({ skipped: 1 });
    expect(lines.some((line) => line.includes('64068') && line.includes('404'))).toBe(true);
  });

  // Regression: the importer asked GET /tasks/:id, which has no description, so every imported
  // task came in without one; and it flattened Runrun.it's HTML to text, losing the formatting.
  test('Runrun.it’s editor markup is cleaned: its classes and styles go, b and i become strong and em', async () => {
    await runImport({
      only: ['boards', 'tasks', 'task-details'],
      descriptions: {
        64068: {
          id: 64068,
          description:
            '<p><span class="ql-color-#132d42" style="background-color: rgb(255, 255, 255);">' +
            'Olá</span> <i>mundo</i> <b>forte</b><script>alert(1)</script></p><p><br></p>',
        },
      },
    });

    const [task] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    expect(task!.description).toBe('<p>Olá <em>mundo</em> <strong>forte</strong></p>');
  });

  test('comments come with their author and time, people who left too; system messages and guests stay out', async () => {
    const { results } = await runImport({ only: ['users', 'boards', 'tasks', 'comments'] });

    const taskId = await ourId('task', 64068);
    const comments = await db
      .select()
      .from(taskComments)
      .where(eq(taskComments.taskId, taskId))
      .orderBy(asc(taskComments.id));
    expect(comments.map((c) => [c.body, c.authorId, c.createdAt, c.editedAt])).toEqual([
      [
        'Comecei pelo login.',
        await ourId('user', 'carla-dias--2'),
        new Date('2026-11-27T18:30:00.000Z'),
        null,
      ],
      [
        'Revisei o changelog antes de sair.',
        await ourId('user', 'rui-antigo'),
        new Date('2026-11-27T18:35:00.000Z'),
        null,
      ],
      [
        'Já pode subir a build 2?',
        await ourId('user', 'bruno-lima'),
        new Date('2026-11-27T18:40:00.000Z'),
        new Date('2026-11-27T18:45:00.000Z'),
      ],
    ]);
    expect(results.comments!.problems).toEqual([
      'comment 791700050 on task 64068: author (guest) not imported',
    ]);
  });
});

describe('time worked: Runrun.it seconds as imported time', () => {
  const TIME_STAGES = ['users', 'boards', 'tasks', 'time-worked'];

  /** The imported time of Runrun.it task `number`, as `[person's Runrun.it id, seconds, day]`. */
  async function importedTimeOf(number: number) {
    const [task] = await db.select().from(tasks).where(eq(tasks.number, number));
    const rows = await db
      .select()
      .from(timeEntries)
      .where(and(eq(timeEntries.taskId, task!.id), eq(timeEntries.source, 'imported')))
      .orderBy(asc(timeEntries.durationSeconds));
    const runrunitIdOf = new Map(
      (
        await db
          .select()
          .from(externalRefs)
          .where(and(eq(externalRefs.companyId, companyId), eq(externalRefs.entityType, 'user')))
      ).map((ref) => [ref.internalId, ref.externalId]),
    );
    return rows.map((row) => [runrunitIdOf.get(row.userId), row.durationSeconds, row.workedOn]);
  }

  /** The fixture's tasks, with these fields changed on task `id`. */
  function tasksWith(id: number, changes: Record<string, unknown>) {
    const all = fixture<Record<string, unknown>[]>('tasks');
    return all.map((task) => (task.id === id ? { ...task, ...changes } : task));
  }

  test("each person gets their own Runrun.it seconds, on the task's close day", async () => {
    await runImport({ only: TIME_STAGES });

    expect(await importedTimeOf(63950)).toEqual([['ana-souza', 7200, '2026-11-20']]);
  });

  test('a task never closed or started is dated on the day it was created; nobody gets zero', async () => {
    await runImport({ only: TIME_STAGES });

    expect(await importedTimeOf(64068)).toEqual([['carla-dias--2', 40549, '2026-11-11']]);
  });

  test("one person whose own number falls short gets the task's whole total", async () => {
    const lists = {
      tasks: tasksWith(63950, {
        time_worked: 58140,
        assignments: [{ assignee_id: 'ana-souza', assignee_name: 'Ana Souza', time_worked: 0 }],
      }),
    };
    await runImport({ only: TIME_STAGES, lists });

    // 16 h 9 min, more than a day: an imported total comes in whole.
    expect(await importedTimeOf(63950)).toEqual([['ana-souza', 58140, '2026-11-20']]);
  });

  test("several people keep their own numbers, and what is missing goes to the first, so the task's total matches", async () => {
    const lists = {
      tasks: tasksWith(64068, {
        time_worked: 40549,
        assignments: [
          { assignee_id: 'carla-dias--2', time_worked: 30000 },
          { assignee_id: 'pessoa-fora-do-import', assignee_name: 'Paula Fora', time_worked: 5000 },
        ],
      }),
    };
    await runImport({ only: TIME_STAGES, lists });

    expect(await importedTimeOf(64068)).toEqual([
      ['pessoa-fora-do-import', 5000, '2026-11-11'],
      ['carla-dias--2', 35549, '2026-11-11'],
    ]);
  });

  test('a task with nobody assigned gets no time, and the problems say so', async () => {
    const lists = { tasks: tasksWith(63950, { time_worked: 3600, assignments: [] }) };
    const { results } = await runImport({ only: TIME_STAGES, lists });

    expect(await importedTimeOf(63950)).toEqual([]);
    expect(results['time-worked']!.problems).toContain(
      'task 63950: 3600 seconds worked, but nobody assigned',
    );
  });

  test('every entry is written by the importer with its time_entry.added event', async () => {
    await runImport({ only: TIME_STAGES });

    const added = (await importerEvents()).filter((event) => event.type === 'time_entry.added');
    expect(added.map((event) => (event.payload as any).after)).toEqual([
      expect.objectContaining({
        source: 'imported',
        durationSeconds: 7200,
        workedOn: '2026-11-20',
      }),
      expect.objectContaining({
        source: 'imported',
        durationSeconds: 40549,
        workedOn: '2026-11-11',
      }),
    ]);
  });

  test('a second run leaves the time as it is, even when Runrun.it now says more', async () => {
    await runImport({ only: TIME_STAGES });
    const grown = tasksWith(63950, {
      time_worked: 9000,
      assignments: [{ assignee_id: 'ana-souza', time_worked: 9000 }],
    });
    await runImport({ only: TIME_STAGES, lists: { tasks: grown }, refresh: true });

    expect(await importedTimeOf(63950)).toEqual([['ana-souza', 7200, '2026-11-20']]);
  });
});

describe('tags: each task keeps its Runrun.it tags, and every imported task is Importada', () => {
  const TAG_STAGES = ['users', 'boards', 'tasks', 'tags'];

  /** The tags on Runrun.it task `number`, as `[name, colour]`, by name. */
  async function tagsOf(number: number) {
    const [task] = await db.select().from(tasks).where(eq(tasks.number, number));
    const rows = await db
      .select({ name: tags.name, color: tags.color })
      .from(taskTags)
      .innerJoin(tags, eq(tags.id, taskTags.tagId))
      .where(eq(taskTags.taskId, task!.id))
      .orderBy(asc(tags.name));
    return rows.map((row) => [row.name, row.color]);
  }

  /** The fixture's tasks, with these fields changed on task `id`. */
  function tasksWith(changesById: Record<number, Record<string, unknown>>) {
    const all = fixture<Record<string, unknown>[]>('tasks');
    return all.map((task) => ({ ...task, ...changesById[task.id as number] }));
  }

  /** A tag of the company, made here (not by the import). */
  async function companyTag(name: string) {
    const [tag] = await db
      .insert(tags)
      .values({
        id: newId(),
        companyId,
        name,
        color: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return tag!;
  }

  test('each imported task gets its tags, with their Runrun.it colours, and Importada', async () => {
    await runImport({ only: TAG_STAGES });

    expect(await tagsOf(64068)).toEqual([
      ['Importada', null],
      ['release', '#ff0000'],
    ]);
    expect(await tagsOf(63950)).toEqual([['Importada', null]]);
  });

  test('the tasks step puts Importada on the tasks it creates, without the Tags step', async () => {
    await runImport({ only: ['users', 'boards', 'tasks'] });

    expect(await tagsOf(64068)).toEqual([['Importada', null]]);
    expect(await tagsOf(63950)).toEqual([['Importada', null]]);
  });

  test('the Tags step puts Importada on tasks imported before it existed, even without Runrun.it tags', async () => {
    await runImport({ only: ['users', 'boards', 'tasks'] });
    // As on a server whose tasks came in before the tag did.
    await db.delete(taskTags);

    const { results } = await runImport({ only: ['tags'] });

    expect(await tagsOf(63950)).toEqual([['Importada', null]]);
    expect(await tagsOf(64068)).toEqual([
      ['Importada', null],
      ['release', '#ff0000'],
    ]);
    expect(results.tags).toMatchObject({ created: 2, unchanged: 0 });
  });

  test('a tag the company has named importada, ignoring accents and capitals, is the one used', async () => {
    const own = await companyTag('IMPORTÁDA');

    await runImport({ only: TAG_STAGES });

    expect(await db.select({ id: tags.id }).from(tags).where(eq(tags.name, 'Importada'))).toEqual([
      { id: own.id },
    ]);
    expect(await tagsOf(63950)).toEqual([['IMPORTÁDA', null]]);
  });

  test('a name the company already has, ignoring accents and capitals, is the same tag', async () => {
    const lists = {
      tasks: tasksWith({
        63950: { tags_data: [{ name: 'integração', color: '#FFCCBC' }] },
        64068: { tags_data: [{ name: 'Integraçao', color: null }] },
      }),
    };
    await runImport({ only: TAG_STAGES, lists });

    const names = await db.select({ name: tags.name }).from(tags).orderBy(asc(tags.name));
    expect(names).toEqual([{ name: 'Importada' }, { name: 'integração' }]);
    expect(await tagsOf(64068)).toEqual([
      ['Importada', null],
      ['integração', '#FFCCBC'],
    ]);
  });

  test('a colour that is not like #RRGGBB comes in as no colour', async () => {
    const lists = {
      tasks: tasksWith({ 63950: { tags_data: [{ name: 'sprint26', color: 'red' }] } }),
    };
    await runImport({ only: TAG_STAGES, lists });

    expect(await tagsOf(63950)).toEqual([
      ['Importada', null],
      ['sprint26', null],
    ]);
  });

  test('a task that was not imported gets no tags, and the problems say so', async () => {
    const lists = {
      tasks: tasksWith({ 64100: { tags_data: [{ name: 'perdida', color: null }] } }),
    };
    const { results } = await runImport({ only: TAG_STAGES, lists });

    const names = (await db.select({ name: tags.name }).from(tags)).map((tag) => tag.name);
    expect(names).not.toContain('perdida');
    expect(results.tags!.problems).toContain('task 64100: not imported, so neither are its tags');
  });

  test('every tag and every task change is written by the importer with its event', async () => {
    await runImport({ only: TAG_STAGES });

    const importada = (await db.select().from(tags).where(eq(tags.name, 'Importada')))[0]!;
    const release = (await db.select().from(tags).where(eq(tags.name, 'release')))[0]!;
    const written = (await importerEvents()).filter(
      (event) => event.type.startsWith('tag') || event.type === 'task.tags_set',
    );
    expect(written.map((event) => [event.type, event.payload])).toEqual([
      ['tag.created', { after: { name: 'Importada', color: null, isArchived: false } }],
      ['task.tags_set', { before: [], after: [importada.id] }],
      ['task.tags_set', { before: [], after: [importada.id] }],
      ['tag.created', { after: { name: 'release', color: '#ff0000', isArchived: false } }],
      ['task.tags_set', { before: [importada.id], after: [importada.id, release.id].sort() }],
    ]);
  });

  test('tags already on a task stay, and a second run adds nothing', async () => {
    await runImport({ only: TAG_STAGES });
    const [task] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    const kept = await companyTag('nossa');
    await db.insert(taskTags).values({ taskId: task!.id, tagId: kept.id, createdAt: new Date() });

    const { results } = await runImport({ only: TAG_STAGES, refresh: true });

    expect(await tagsOf(64068)).toEqual([
      ['Importada', null],
      ['nossa', null],
      ['release', '#ff0000'],
    ]);
    expect(results.tags).toMatchObject({ created: 0, unchanged: 2 });
    const tagEvents = (await importerEvents()).filter((event) => event.type === 'task.tags_set');
    expect(tagEvents).toHaveLength(3);
  });

  test('Importada is never taken off: a person removing it is not overruled by a refresh of the tasks', async () => {
    await runImport({ only: ['users', 'boards', 'tasks'] });
    const [task] = await db.select().from(tasks).where(eq(tasks.number, 63950));
    await db.delete(taskTags).where(eq(taskTags.taskId, task!.id));

    await runImport({ only: ['users', 'boards', 'tasks'], refresh: true });

    // The tasks step tags only the tasks it creates; the Tags step is what backfills.
    expect(await tagsOf(63950)).toEqual([]);
  });
});

describe('former people: Runrun.it users who have left', () => {
  /** The person imported from the Runrun.it user `externalId`. */
  async function person(externalId: string) {
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.id, await ourId('user', externalId)));
    return row!;
  }

  test('someone a task names who is not in GET /users comes in as former: inactive, no email, no password', async () => {
    await runImport({ only: ['users', 'boards', 'tasks'] });

    const paulaId = await ourId('user', 'pessoa-fora-do-import');
    expect(await person('pessoa-fora-do-import')).toMatchObject({
      name: 'Paula Antiga',
      username: 'paula',
      email: null,
      passwordHash: null,
      isActive: false,
      role: 'member',
      profileId: await builtInProfile('member'),
    });
    const created = (await importerEvents()).find(
      (e) => e.type === 'user.imported' && e.entityId === paulaId,
    );
    expect(created!.payload).toMatchObject({
      source: 'runrunit',
      externalId: 'pessoa-fora-do-import',
      isFormer: true,
      before: null,
      after: { name: 'Paula Antiga', email: null, isActive: false },
    });
  });

  test('a former person is a board member like anybody else, never a board admin', async () => {
    await runImport({ only: ['users', 'boards', 'tasks'] });

    const [membership] = await db
      .select()
      .from(boardMembers)
      .where(eq(boardMembers.userId, await ourId('user', 'pessoa-fora-do-import')));
    expect(membership).toMatchObject({ boardId: await ourId('board', 288400), isAdmin: false });
  });

  // Regression: the tasks brought Paula in as a former person, so a second run's teams import
  // found her and added her to the team that lists her, writing a new event on a re-run.
  test('a former person joins no team, even one Runrun.it lists them in', async () => {
    await runImport({ only: ['users', 'boards', 'tasks'] });

    await runImport({ only: ['teams'] });

    const support = await ourId('team', 148472);
    const members = await db.select().from(teamMembers).where(eq(teamMembers.teamId, support));
    expect(members.map((member) => member.userId)).toEqual([await ourId('user', 'ana-souza')]);
  });

  test('the creator of a task who has left stays its creator', async () => {
    const byRui = { ...taskFixture(64068), user_id: 'rui-antigo', user_name: 'Rui Antigo' };

    await runImport({ only: ['users', 'boards', 'tasks'], lists: { tasks: [byRui] } });

    const [task] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    expect(task!.createdBy).toBe(await ourId('user', 'rui-antigo'));
    expect(await person('rui-antigo')).toMatchObject({ name: 'Rui Antigo', isActive: false });
  });

  // Regression: tasks imported before former people existed came in without their creator, and
  // a re-run never set it, so the dev database would have kept them that way.
  test('a task imported without its creator gets them on the next run', async () => {
    const byRui = { ...taskFixture(64068), user_id: 'rui-antigo', user_name: 'Rui Antigo' };
    await runImport({ only: ['users', 'boards', 'tasks'], lists: { tasks: [byRui] } });
    await db.update(tasks).set({ createdBy: null }).where(eq(tasks.number, 64068));

    await runImport({ only: ['tasks'], refresh: true, lists: { tasks: [byRui] } });

    const [task] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    expect(task!.createdBy).toBe(await ourId('user', 'rui-antigo'));
    const change = (await importerEvents()).find(
      (e) => e.type === 'task.imported' && (e.payload as { before: unknown }).before !== null,
    );
    expect(change!.payload).toMatchObject({
      before: { createdBy: null },
      after: { createdBy: await ourId('user', 'rui-antigo') },
    });
  });

  test('with no name in the record, the Runrun.it id is the name, and the problems say so', async () => {
    const nameless = {
      ...taskFixture(64068),
      assignments: [{ id: 'a9', task_id: 64068, assignee_id: 'sem-nome', team_id: 425199 }],
    };

    const { results } = await runImport({
      only: ['users', 'boards', 'tasks'],
      lists: { tasks: [nameless] },
    });

    expect(await person('sem-nome')).toMatchObject({ name: 'sem-nome', isActive: false });
    expect(results.tasks!.problems).toEqual([
      'user sem-nome: left Runrun.it and no record gives a name, so the Runrun.it id is the name',
    ]);
    expect(results.tasks!.skipped).toBe(0);
  });

  test('someone named by many tasks and comments is created once, and a re-run writes nothing', async () => {
    await runImport({ only: ['users', 'boards', 'tasks', 'comments'] });
    const eventCount = (await importerEvents()).length;

    await runImport({ only: ['tasks', 'comments'], refresh: true });

    const paulaRefs = await db
      .select()
      .from(externalRefs)
      .where(eq(externalRefs.externalId, 'pessoa-fora-do-import'));
    expect(paulaRefs).toHaveLength(1);
    expect(await db.select().from(users).where(eq(users.name, 'Paula Antiga'))).toHaveLength(1);
    expect(await importerEvents()).toHaveLength(eventCount);
  });

  test('a former person who shows up again in GET /users is the same person, active again', async () => {
    await runImport({ only: ['users', 'boards', 'tasks'] });
    const formerId = await ourId('user', 'pessoa-fora-do-import');
    const rehired = {
      id: 'pessoa-fora-do-import',
      name: 'Paula Antiga',
      email: 'paula@example.com',
      is_master: false,
      is_manager: true,
      language: 'pt-BR',
    };

    await runImport({
      only: ['users'],
      refresh: true,
      lists: { users: [...fixture<unknown[]>('users'), rehired] },
    });

    expect(await ourId('user', 'pessoa-fora-do-import')).toBe(formerId);
    expect(await person('pessoa-fora-do-import')).toMatchObject({
      username: 'paula',
      email: 'paula@example.com',
      isActive: true,
      role: 'manager',
      profileId: await builtInProfile('manager'),
      passwordHash: null,
    });
  });

  test('somebody deactivated here who is still in GET /users stays inactive', async () => {
    await runImport({ only: ['users'] });
    await db
      .update(users)
      .set({ isActive: false })
      .where(eq(users.id, await ourId('user', 'bruno-lima')));

    await runImport({ only: ['users'], refresh: true });

    expect((await person('bruno-lima')).isActive).toBe(false);
  });
});

describe('events', () => {
  test('every imported row has its *.imported event, written by the importer', async () => {
    await runImport();

    const written = await importerEvents();
    const created = (type: string) =>
      written.filter((e) => e.type === type && (e.payload as { before: unknown }).before === null);
    // Three from GET /users, and the two former people a task and a comment name.
    expect(created('user.imported')).toHaveLength(5);
    expect(created('team.imported')).toHaveLength(2);
    expect(created('client.imported')).toHaveLength(2);
    expect(created('project.imported')).toHaveLength(2);
    expect(created('task_type.imported')).toHaveLength(65);
    expect(created('board.imported')).toHaveLength(1);
    expect(created('board.stage_imported')).toHaveLength(5);
    expect(created('task.imported')).toHaveLength(2);
    expect(created('comment.imported')).toHaveLength(3);

    const taskId = await ourId('task', 64068);
    const taskEvent = written.find((e) => e.type === 'task.imported' && e.entityId === taskId);
    expect(taskEvent!.payload).toMatchObject({
      source: 'runrunit',
      externalId: '64068',
      before: null,
      after: { number: 64068, title: 'Elaborar changelog', isUrgent: true },
    });
    // The description arrives later, as a change of the task.
    expect(
      written.find(
        (e) =>
          e.type === 'task.imported' &&
          e.entityId === taskId &&
          (e.payload as { before: unknown }).before !== null,
      )!.payload,
    ).toMatchObject({ before: { description: null } });
  });
});

describe('idempotency', () => {
  test('a second run changes nothing, writes no event and asks Runrun.it nothing', async () => {
    await runImport();
    const before = await snapshot();
    const eventCount = (await importerEvents()).length;

    const second = await runImport();

    expect(await snapshot()).toEqual(before);
    expect(await importerEvents()).toHaveLength(eventCount);
    expect(second.requests).toEqual([]);
    for (const counts of Object.values(second.results)) {
      expect(counts.created + counts.updated).toBe(0);
    }
  });

  test('with refresh, a task renamed in Runrun.it is renamed here, keeping its id', async () => {
    await runImport();
    const taskId = await ourId('task', 64068);
    const renamed = fixture<{ id: number; title: string }[]>('tasks').map((task) =>
      task.id === 64068 ? { ...task, title: 'Elaborar o changelog da build 2' } : task,
    );

    const { results, requests } = await runImport({
      refresh: true,
      only: ['tasks'],
      lists: { tasks: renamed },
    });

    expect(requests).toHaveLength(1);
    expect(results.tasks).toMatchObject({ created: 0, updated: 1, unchanged: 1 });
    const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task!.title).toBe('Elaborar o changelog da build 2');
    expect((await importerEvents()).at(-1)!.payload).toEqual({
      source: 'runrunit',
      externalId: '64068',
      before: { title: 'Elaborar changelog' },
      after: { title: 'Elaborar o changelog da build 2' },
    });
  });

  test('a task deleted here is not imported again: its number stays taken (spec §28)', async () => {
    await runImport();
    await executeCommand(db, { actor: actorFor(admin), now: new Date() }, deleteTask, {
      number: 64068,
    });

    const { results } = await runImport({ refresh: true, only: ['tasks'] });

    expect(results.tasks!.created).toBe(0);
    expect(results.tasks!.problems).toContain(
      'task 64068: the number #64068 belongs to a task deleted here',
    );
    const [row] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.number, 64068)));
    expect(row).toBeUndefined();
  });
});

describe('pages, resume and the 429', () => {
  const manyClients = Array.from({ length: 130 }, (_, index) => ({
    id: 1000 + index,
    name: `Cliente ${index + 1}`,
    is_visible: true,
  }));

  test('a list is read 100 a page until a page comes back short', async () => {
    const { requests, results } = await runImport({
      only: ['clients'],
      lists: { clients: manyClients },
    });

    expect(requests).toEqual(['/clients?limit=100&page=1', '/clients?limit=100&page=2']);
    expect(results.clients!.created).toBe(130);
  });

  test('a 429 stops the run for good, with what was done saved', async () => {
    const run = runImport({ only: ['clients'], lists: { clients: manyClients }, rateLimitAt: 2 });

    await expect(run).rejects.toBeInstanceOf(RunrunitRateLimitError);

    expect(await db.select().from(clients)).toHaveLength(100);
    const progress = JSON.parse(await readFile(join(dir, 'progress.json'), 'utf8'));
    expect(progress.clients).toMatchObject({ status: 'running', cursor: { page: 2 } });
  });

  test('after a 429 nothing more is sent, not even for the next entities', async () => {
    const { source, progress, requests } = await fakeSource(dir, { rateLimitAt: 1 });

    await expect(
      importFromRunrunit({
        db,
        source,
        progress,
        companyId,
        only: ['users', 'teams'],
        files: importFilesIn(filesDir.path),
      }),
    ).rejects.toBeInstanceOf(RunrunitRateLimitError);

    expect(requests).toEqual(['/users?limit=100&page=1']);
  });

  test('a run stopped mid-entity continues where it stopped and ends like a run that never stopped', async () => {
    await expect(
      runImport({ only: ['clients'], lists: { clients: manyClients }, rateLimitAt: 2 }),
    ).rejects.toBeInstanceOf(RunrunitRateLimitError);

    const resumed = await runImport({ only: ['clients'], lists: { clients: manyClients } });

    // Page 1 is neither asked for again nor imported again.
    expect(resumed.requests).toEqual(['/clients?limit=100&page=2']);
    expect(resumed.lines).toContain('[clients] continuing at page 2');
    expect(resumed.results.clients!.created).toBe(30);
    expect(await db.select().from(clients)).toHaveLength(130);
    expect(new Set((await db.select().from(clients)).map((c) => c.name)).size).toBe(130);
  });

  test('a per-task entity stopped halfway continues with the tasks it had not read', async () => {
    await runImport({ only: ['boards', 'tasks'] });
    // The newest task’s details are read; the next request gets a 429.
    await expect(runImport({ only: ['task-details'], rateLimitAt: 2 })).rejects.toBeInstanceOf(
      RunrunitRateLimitError,
    );

    const resumed = await runImport({ only: ['task-details'] });

    expect(resumed.requests).toEqual(['/tasks/63950/description']);
    const [task] = await db.select().from(tasks).where(eq(tasks.number, 64068));
    expect(task!.description).toContain('Listar as mudanças');
  });

  test('a resumed refresh does not ask again for what it fetched before the stop', async () => {
    await runImport({ only: ['clients'], lists: { clients: manyClients } });
    await expect(
      runImport({
        only: ['clients'],
        refresh: true,
        lists: { clients: manyClients },
        rateLimitAt: 2,
      }),
    ).rejects.toBeInstanceOf(RunrunitRateLimitError);

    const resumed = await runImport({
      only: ['clients'],
      refresh: true,
      lists: { clients: manyClients },
    });

    expect(resumed.requests).toEqual(['/clients?limit=100&page=2']);
  });

  test('an unknown entity in --only is refused before anything runs', async () => {
    await expect(runImport({ only: ['followers'] })).rejects.toThrow(/Unknown entities: followers/);
  });
});

describe('--boards: only some boards, complete', () => {
  type Record = { id: number; board_id?: number; board_stage_id?: number; name?: string };
  const stageFixture = fixture<Record[]>('board_288400_stages');
  const [developmentTask] = fixture<Record[]>('tasks');

  /** A board numbered `n` with its own copy of the fixture's stages and one task. */
  function sprint(n: number) {
    const boardId = 900_000 + n;
    const stages = stageFixture.map((stage, index) => ({
      ...stage,
      id: boardId * 10 + index,
      board_id: boardId,
    }));
    const task = {
      ...developmentTask,
      id: 70_000 + n,
      title: `Tarefa da Sprint ${n}`,
      board_id: boardId,
      board_stage_id: stages[0]!.id,
    };
    return { board: { id: boardId, name: `Sprint ${n}`, is_public: false }, stages, task };
  }

  const sprints = [1, 2, 3].map(sprint);
  const options = {
    lists: {
      boards: [...fixture<Record[]>('boards'), ...sprints.map((s) => s.board)],
      tasks: [...fixture<Record[]>('tasks'), ...sprints.map((s) => s.task)],
    },
    stages: Object.fromEntries(sprints.map((s) => [s.board.id, s.stages])),
  };

  const importedBoardNames = async () =>
    (await db.select().from(boards)).map((board) => board.name).sort();

  test('a range of names imports those boards with their tasks, descriptions and comments', async () => {
    const { requests } = await runImport({ ...options, boards: ['Sprint 1..2'] });

    expect(await importedBoardNames()).toEqual(['Sprint 1', 'Sprint 2']);
    const titles = (await db.select().from(tasks)).map((task) => task.title).sort();
    expect(titles).toEqual(['Tarefa da Sprint 1', 'Tarefa da Sprint 2']);
    const taskRequests = requests.filter((path) => path.startsWith('/tasks'));
    expect(taskRequests).toEqual([
      '/tasks?board_id=900001&bypass_status_default=true&sort=id&sort_dir=asc&limit=100&page=1',
      '/tasks?board_id=900002&bypass_status_default=true&sort=id&sort_dir=asc&limit=100&page=1',
      '/tasks/70002/description',
      '/tasks/70001/description',
      '/tasks/70002/comments?exclude_system_messages=true&limit=50',
      '/tasks/70001/comments?exclude_system_messages=true&limit=50',
    ]);
    expect(requests.filter((path) => path.includes('/stages'))).toEqual([
      '/boards/900001/stages?limit=100',
      '/boards/900002/stages?limit=100',
    ]);
  });

  test('a board is chosen by its Runrun.it id or its name in any case', async () => {
    await runImport({ ...options, boards: ['desenvolvimento', '900003'] });

    expect(await importedBoardNames()).toEqual(['Desenvolvimento', 'Sprint 3']);
  });

  test('the descriptions and comments read are only those of the chosen boards’ tasks', async () => {
    await runImport({ ...options });
    const focused = await runImport({ ...options, refresh: true, boards: ['Sprint 3'] });

    const perTask = focused.requests.filter((path) => /^\/tasks\/\d+/.test(path));
    expect(perTask).toEqual([
      '/tasks/70003/description',
      '/tasks/70003/comments?exclude_system_messages=true&limit=50',
    ]);
  });

  test('a board that does not exist is refused before anything is imported', async () => {
    const peopleBefore = await db.select().from(users);

    const run = runImport({ ...options, boards: ['Sprint 1..5'] });

    await expect(run).rejects.toThrow(/No board named: Sprint 4, Sprint 5/);
    expect(await db.select().from(boards)).toHaveLength(0);
    expect(await db.select().from(users)).toEqual(peopleBefore);
  });
});
