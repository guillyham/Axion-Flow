// Personal automations run by the worker (plan 2026-12-03, batch 1): every trigger and action,
// who starts a rule, and the safety rules (loop guard, one run per event, permissions).
//
// The data is made through the API (`app.inject`), as people make it; the handler is then given
// the events those requests wrote, in `seq` order, the way the dispatcher would — including the
// events the rules themselves wrote, so that a rule that could start another one would show it.
import {
  events,
  notifications,
  personalAutomationRuns,
  taskAssignees,
  taskComments,
  taskFollowers,
  tasks,
  taskTags,
  timeEntries,
  type Db,
} from '@rr/db';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '@rr/api/src/test/helpers.js';
import {
  localNoonAfterDays,
  type PersonalAutomationBody,
  type PersonalAutomationTrigger,
  type StoredEvent,
} from '@rr/shared';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { EventHandler } from './outbox.js';
import { createPersonalAutomationHandler } from './personal-automations.js';

const HANDLED_AT = new Date('2026-12-03T15:00:00.000Z');
const TIME_ZONE = 'America/Sao_Paulo';

let t: TestApp;
let app: TestApp['app'];
let db: Db;
let handler: EventHandler;

let admin: TestUser;
let owner: TestUser;
let colleague: TestUser;
const cookies = {} as Record<'admin' | 'owner' | 'colleague', string>;
type Who = keyof typeof cookies;

let boardId: string;
let projectId: string;
let workingId: string;
let pausedId: string;
let doneId: string;
let abortedId: string;
let tagIds: string[];
/** The highest `seq` already given to the handler. */
let lastSeq = 0;

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  const response = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return response;
}
async function ok(
  who: Who,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) {
  const response = await call(who, method, path, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.body === '' ? undefined : response.json();
}

const rule = (
  trigger: PersonalAutomationTrigger,
  actions: PersonalAutomationBody['actions'],
  extra: Partial<PersonalAutomationBody> = {},
): PersonalAutomationBody => ({
  name: `Regra ${trigger}`,
  description: '',
  isEnabled: true,
  trigger,
  actorScope: 'me',
  triggerStageId: null,
  conditions: {
    boardId: null,
    projectId: null,
    taskTypeId: null,
    stageId: null,
    tag: null,
    urgency: null,
    assignee: null,
    delivery: null,
  },
  actions,
  ...extra,
});
const save = (who: Who, body: PersonalAutomationBody) => ok(who, 'POST', '/me/automations', body);
const newTask = (who: Who, body: object = {}) =>
  ok(who, 'POST', '/tasks', { boardId, projectId, title: 'Tarefa', ...body });
const move = (who: Who, number: number, stageId: string) =>
  ok(who, 'POST', `/tasks/${number}/move`, { stageId });
const addTag = (tagId: string) => ({ kind: 'add_tags' as const, tagIds: [tagId] });

/** The events written since the last call, in `seq` order. */
async function newEvents(): Promise<StoredEvent[]> {
  const rows = (await db
    .select()
    .from(events)
    .where(gt(events.seq, lastSeq))
    .orderBy(asc(events.seq))) as StoredEvent[];
  lastSeq = rows.at(-1)?.seq ?? lastSeq;
  return rows;
}

/** Gives the handler every new event, then the events it wrote, until nothing new is written. */
async function dispatch(): Promise<void> {
  for (let round = 0; round < 5; round++) {
    const pending = await newEvents();
    if (pending.length === 0) return;
    for (const event of pending) await handler.handle(event);
  }
  throw new Error('rules kept writing events');
}

async function tagsOf(taskId: string): Promise<string[]> {
  const rows = await db.select().from(taskTags).where(eq(taskTags.taskId, taskId));
  return rows.map((row) => row.tagId).sort();
}
async function taskRow(taskId: string) {
  const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  return row!;
}
async function runsOf(automationId: string) {
  return db
    .select()
    .from(personalAutomationRuns)
    .where(eq(personalAutomationRuns.automationId, automationId))
    .orderBy(asc(personalAutomationRuns.ranAt));
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member: owner } = await seedCompany(db, { timezone: TIME_ZONE }));
  colleague = await createTestUser(db, admin, { role: 'member', name: 'Cora Colega' });
  for (const [who, user] of Object.entries({ admin, owner, colleague }))
    cookies[who as Who] = await loginAs(app, user);

  boardId = (
    await ok('admin', 'POST', '/boards', {
      name: 'Regras pessoais',
      memberIds: [owner.id, colleague.id],
    })
  ).id;
  const stages: Record<string, string> = {};
  for (const [name, timeBehaviour, isAborted] of [
    ['Trabalhando', 'counting', false],
    ['Pausado', 'paused', false],
    ['Entregue', 'done', false],
    ['Abortado', 'done', true],
  ] as const)
    stages[name] = (
      await ok('admin', 'POST', `/boards/${boardId}/stages`, { name, timeBehaviour, isAborted })
    ).id;
  workingId = stages.Trabalhando!;
  pausedId = stages.Pausado!;
  doneId = stages.Entregue!;
  abortedId = stages.Abortado!;
  tagIds = [];
  for (const name of ['Começou', 'Pausou', 'Terminou', 'Outra'])
    tagIds.push((await ok('admin', 'POST', '/tags', { name })).id);
  projectId = await createTestProject(db, admin);

  handler = createPersonalAutomationHandler({ db, now: () => HANDLED_AT });
});

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  for (const who of ['admin', 'owner', 'colleague'] as const) {
    const listed = await ok(who, 'GET', '/me/automations');
    for (const automation of listed.items)
      await ok(who, 'DELETE', `/me/automations/${automation.id}`);
  }
  // Nobody's timer runs from one test into the next.
  await db
    .update(timeEntries)
    .set({ endedAt: sql`${timeEntries.startedAt} + interval '1 second'` })
    .where(isNull(timeEntries.endedAt));
  await newEvents();
});

describe('timer and finishing triggers (as before batch 1)', () => {
  test('play and pause apply ordered tag actions without touching other tags or replaying no-ops', async () => {
    await save('owner', rule('timer_started', [addTag(tagIds[0]!)]));
    await save('admin', rule('timer_started', [addTag(tagIds[2]!)]));
    await save(
      'owner',
      rule('timer_paused', [{ kind: 'remove_tags', tagIds: [tagIds[0]!] }, addTag(tagIds[1]!)]),
    );
    const task = await newTask('owner', { assigneeIds: [owner.id] });
    await ok('owner', 'PUT', `/tasks/${task.number}/tags`, { tagIds: [tagIds[3]] });
    await ok('owner', 'POST', `/tasks/${task.number}/timer/start`);
    await dispatch();
    expect(await tagsOf(task.id)).toEqual([tagIds[0]!, tagIds[3]!].sort());

    await ok('owner', 'POST', `/tasks/${task.number}/timer/pause`);
    await ok('owner', 'POST', `/tasks/${task.number}/timer/start`);
    await ok('owner', 'POST', `/tasks/${task.number}/timer/pause`);
    await dispatch();
    expect(await tagsOf(task.id)).toEqual([tagIds[1]!, tagIds[3]!].sort());
  });

  test.each([
    ['task_delivered', () => doneId],
    ['task_aborted', () => abortedId],
  ] as const)('%s runs only for the person who finished the task', async (trigger, stageId) => {
    await save('owner', rule(trigger, [addTag(tagIds[2]!)]));
    await save('admin', rule(trigger, [addTag(tagIds[0]!)]));
    const task = await newTask('owner');
    await move('owner', task.number, stageId());
    await dispatch();
    expect(await tagsOf(task.id)).toEqual([tagIds[2]!]);
  });
});

describe('who starts a rule', () => {
  test('someone else creating a task starts an "others" rule only when the owner is in its orbit', async () => {
    await save('owner', rule('task_created', [addTag(tagIds[0]!)], { actorScope: 'others' }));
    const unrelated = await newTask('colleague');
    const assignedToOwner = await newTask('colleague', { assigneeIds: [owner.id] });
    const ownOwn = await newTask('owner', { assigneeIds: [owner.id] });
    await dispatch();
    expect(await tagsOf(unrelated.id)).toEqual([]);
    expect(await tagsOf(assignedToOwner.id)).toEqual([tagIds[0]!]);
    expect(await tagsOf(ownOwn.id)).toEqual([]);
  });

  test('being assigned starts the rule for the person assigned only', async () => {
    const saved = await save(
      'owner',
      rule('task_assigned_to_me', [{ kind: 'set_urgent' }], { actorScope: 'others' }),
    );
    const forColleague = await newTask('admin', { assigneeIds: [colleague.id] });
    const forOwner = await newTask('admin');
    await ok('admin', 'PATCH', `/tasks/${forOwner.number}`, { assigneeIds: [owner.id] });
    await dispatch();
    expect((await taskRow(forOwner.id)).isUrgent).toBe(true);
    expect((await taskRow(forColleague.id)).isUrgent).toBe(false);
    expect(await runsOf(saved.id)).toEqual([
      expect.objectContaining({ taskId: forOwner.id, outcome: 'applied' }),
    ]);
  });

  test('a column trigger runs when the task enters that column, whoever moves it', async () => {
    await save(
      'owner',
      rule('task_moved_to_stage', [{ kind: 'add_comment', body: 'Entrou em Trabalhando' }], {
        actorScope: 'anyone',
        triggerStageId: workingId,
      }),
    );
    const task = await newTask('owner', { assigneeIds: [owner.id] });
    await move('colleague', task.number, workingId);
    await move('colleague', task.number, pausedId);
    await dispatch();
    const comments = await db.select().from(taskComments).where(eq(taskComments.taskId, task.id));
    expect(comments).toEqual([
      expect.objectContaining({ authorId: owner.id, body: 'Entrou em Trabalhando' }),
    ]);
  });

  test('reopening a finished task starts a reopened rule', async () => {
    await save('owner', rule('task_reopened', [addTag(tagIds[3]!)]));
    // Only an assignee may reopen a finished task.
    const task = await newTask('owner', { assigneeIds: [owner.id] });
    await move('owner', task.number, doneId);
    await dispatch();
    expect(await tagsOf(task.id)).toEqual([]);
    await move('owner', task.number, pausedId);
    await dispatch();
    expect(await tagsOf(task.id)).toEqual([tagIds[3]!]);
  });

  test('a mention of the owner can notify them, once per event however many rules ask', async () => {
    const first = await save(
      'owner',
      rule('mentioned', [{ kind: 'notify_me' }, { kind: 'follow' }], { actorScope: 'others' }),
    );
    await save('owner', rule('mentioned', [{ kind: 'notify_me' }], { actorScope: 'others' }));
    const task = await newTask('colleague');
    await ok('colleague', 'POST', `/tasks/${task.number}/comments`, {
      body: '@Owner veja',
      mentions: [owner.id],
    });
    await ok('colleague', 'POST', `/tasks/${task.number}/comments`, {
      body: 'sem menção',
      mentions: [],
    });
    await dispatch();
    const told = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, owner.id), eq(notifications.kind, 'automation')));
    expect(told).toEqual([
      expect.objectContaining({ taskId: task.id, data: { automationId: first.id } }),
    ]);
    const following = await db
      .select()
      .from(taskFollowers)
      .where(and(eq(taskFollowers.taskId, task.id), eq(taskFollowers.userId, owner.id)));
    expect(following).toHaveLength(1);
  });

  test('only people start rules: events from the system never do', async () => {
    const saved = await save('owner', rule('task_created', [addTag(tagIds[0]!)]));
    const task = await newTask('owner');
    const [created] = (await newEvents()).filter((event) => event.type === 'task.created');
    await handler.handle({ ...created!, actorType: 'system' });
    expect(await runsOf(saved.id)).toEqual([]);
    expect(await tagsOf(task.id)).toEqual([]);
  });
});

describe('actions', () => {
  test('assign and unassign change only the people they name', async () => {
    await save(
      'owner',
      rule('task_created', [
        { kind: 'assign', userId: colleague.id },
        { kind: 'unassign', userId: owner.id },
      ]),
    );
    const task = await newTask('owner', { assigneeIds: [owner.id, admin.id] });
    await dispatch();
    const assigned = await db
      .select({ userId: taskAssignees.userId })
      .from(taskAssignees)
      .where(eq(taskAssignees.taskId, task.id));
    expect(assigned.map((row) => row.userId).sort()).toEqual([admin.id, colleague.id].sort());
  });

  test('set due date puts the date that many days after the run, at local noon', async () => {
    await save('owner', rule('task_created', [{ kind: 'set_due_date', dayCount: 3 }]));
    const task = await newTask('owner');
    await dispatch();
    expect((await taskRow(task.id)).desiredDueAt).toEqual(
      localNoonAfterDays(HANDLED_AT, 3, TIME_ZONE),
    );
  });

  test('clear urgent and move to column act on the task as it is after the action before', async () => {
    await save(
      'owner',
      rule('task_created', [
        { kind: 'clear_urgent' },
        { kind: 'move_to_stage', stageId: pausedId },
      ]),
    );
    const task = await newTask('owner', { isUrgent: true });
    await dispatch();
    const row = await taskRow(task.id);
    expect(row).toMatchObject({ isUrgent: false, stageId: pausedId });
  });

  test("play and pause actions start and stop only the owner's own timer", async () => {
    await save(
      'owner',
      rule('task_assigned_to_me', [{ kind: 'start_timer' }], { actorScope: 'others' }),
    );
    await save('owner', rule('comment_added', [{ kind: 'pause_timer' }]));
    const task = await newTask('admin', { assigneeIds: [owner.id] });
    await dispatch();
    const running = () =>
      db
        .select({ userId: timeEntries.userId })
        .from(timeEntries)
        .where(and(eq(timeEntries.taskId, task.id), isNull(timeEntries.endedAt)));
    expect(await running()).toEqual([{ userId: owner.id }]);
    await ok('owner', 'POST', `/tasks/${task.number}/comments`, { body: 'Parando', mentions: [] });
    await dispatch();
    expect(await running()).toEqual([]);
  });

  // Regression (2026-12-04, personal-automation-rules e2e after clients.spec): hours typed by hand
  // have no end either, and the pause took such an entry for the running timer, found it on
  // another task and did nothing.
  test('pause stops the timer when the owner also logged hours by hand on another task', async () => {
    const typedBefore = await newTask('owner', { assigneeIds: [owner.id] });
    await ok('owner', 'POST', `/tasks/${typedBefore.number}/time-entries`, {
      workedOn: '2026-12-03',
      durationSeconds: 3600,
      note: null,
    });
    await save(
      'owner',
      rule('task_assigned_to_me', [{ kind: 'start_timer' }], { actorScope: 'others' }),
    );
    await save('owner', rule('comment_added', [{ kind: 'pause_timer' }]));
    const task = await newTask('admin', { assigneeIds: [owner.id] });
    await dispatch();
    const timerRunsOnTask = async () => {
      const [timer] = await db
        .select({ taskId: timeEntries.taskId })
        .from(timeEntries)
        .where(eq(timeEntries.runningUserId, owner.id));
      return timer?.taskId === task.id;
    };
    expect(await timerRunsOnTask()).toBe(true);

    await ok('owner', 'POST', `/tasks/${task.number}/comments`, { body: 'Parando', mentions: [] });
    await dispatch();

    expect(await timerRunsOnTask()).toBe(false);
  });
});

describe('safety', () => {
  test("a rule's own changes never start rules, so a comment rule cannot loop", async () => {
    await save(
      'owner',
      rule('comment_added', [{ kind: 'add_comment', body: 'Recebido' }], {
        actorScope: 'anyone',
      }),
    );
    const task = await newTask('owner', { assigneeIds: [owner.id] });
    await ok('colleague', 'POST', `/tasks/${task.number}/comments`, { body: 'Olá', mentions: [] });
    await dispatch();
    const comments = await db.select().from(taskComments).where(eq(taskComments.taskId, task.id));
    expect(comments.map((comment) => comment.body).sort()).toEqual(['Olá', 'Recebido']);
    const written = await db
      .select()
      .from(events)
      .where(and(eq(events.type, 'comment.created'), sql`${events.automationId} IS NOT NULL`));
    expect(written.length).toBeGreaterThanOrEqual(1);
  });

  test('an event given to the worker twice runs each rule once', async () => {
    const saved = await save('owner', rule('task_created', [{ kind: 'set_urgent' }]));
    await newTask('owner');
    const pending = await newEvents();
    for (const event of pending) await handler.handle(event);
    for (const event of pending) await handler.handle(event);
    expect(await runsOf(saved.id)).toHaveLength(1);
  });

  test('disabled rules and conditions that do not hold do nothing', async () => {
    await save('owner', { ...rule('task_created', [addTag(tagIds[0]!)]), isEnabled: false });
    const urgentOnly = rule('task_created', [addTag(tagIds[1]!)]);
    urgentOnly.conditions = { ...urgentOnly.conditions, urgency: 'urgent' };
    await save('owner', urgentOnly);
    const lacksTag = rule('task_created', [addTag(tagIds[2]!)]);
    lacksTag.conditions = { ...lacksTag.conditions, tag: { tagId: tagIds[3]!, presence: 'lacks' } };
    await save('owner', lacksTag);
    const task = await newTask('owner');
    await dispatch();
    expect(await tagsOf(task.id)).toEqual([tagIds[2]!]);
  });

  test('an archived tag is never added, and the rule still runs', async () => {
    const temporary = (await ok('admin', 'POST', '/tags', { name: 'Arquivada depois' })).id;
    await save('owner', rule('task_created', [addTag(temporary), { kind: 'set_urgent' }]));
    await ok('admin', 'PATCH', `/tags/${temporary}`, { isArchived: true });
    const task = await newTask('owner');
    await dispatch();
    expect(await tagsOf(task.id)).toEqual([]);
    expect((await taskRow(task.id)).isUrgent).toBe(true);
  });

  test('a rule never does what its owner may no longer do: the action is skipped and logged', async () => {
    const saved = await save('owner', rule('timer_started', [addTag(tagIds[0]!)]));
    const task = await newTask('owner', { assigneeIds: [owner.id] });
    // Someone who already counted time on a task may still play it without the work grant.
    await ok('owner', 'POST', `/tasks/${task.number}/timer/start`);
    await ok('owner', 'POST', `/tasks/${task.number}/timer/pause`);
    await newEvents();
    const previous = (await ok('owner', 'GET', '/auth/me')).profile.id;
    const noEdits = await ok('admin', 'POST', '/permission-profiles', {
      name: 'Sem edição',
      grants: [],
    });
    // Another profile ends the person's sessions, so they log in again under it.
    await ok('admin', 'PATCH', `/users/${owner.id}`, { profileId: noEdits.id });
    cookies.owner = await loginAs(app, owner);
    try {
      await ok('owner', 'POST', `/tasks/${task.number}/timer/start`);
      await dispatch();
      expect(await tagsOf(task.id)).toEqual([]);
      expect(await runsOf(saved.id)).toEqual([
        expect.objectContaining({ outcome: 'skipped', skipReason: 'not_allowed' }),
      ]);
    } finally {
      await ok('admin', 'PATCH', `/users/${owner.id}`, { profileId: previous });
      cookies.owner = await loginAs(app, owner);
    }
  });

  test("a column's rules still apply to a rule's move, and the run report says why it skipped", async () => {
    const saved = await save(
      'owner',
      rule('task_created', [{ kind: 'move_to_stage', stageId: doneId }]),
    );
    const columnRule = await ok('admin', 'POST', `/boards/${boardId}/column-rules`, {
      stageId: doneId,
      requirement: { kind: 'description_text', text: 'Changelog' },
      taskTypeIds: null,
    });
    try {
      const task = await newTask('owner');
      await dispatch();
      expect((await taskRow(task.id)).stageId).not.toBe(doneId);
      const { rows } = await db.execute(
        sql`SELECT person, automation, task_number, outcome, skip_reason, skipped_action_count
            FROM report_personal_automation_runs WHERE automation_id = ${saved.id}`,
      );
      expect(rows).toEqual([
        expect.objectContaining({
          automation: 'Regra task_created',
          task_number: task.number,
          outcome: 'Não pôde agir',
          skip_reason: 'Regras da coluna',
          skipped_action_count: 1,
        }),
      ]);
    } finally {
      await ok('admin', 'DELETE', `/column-rules/${columnRule.items[0].id}`);
    }
  });
});
