// Bug 2026-12-10 (owner: "task on a cross board, aren't calling the confirm opening the other tasks
// prompt"): a task a "Criar em outro quadro" rule created on another board lists its chain's next
// step as "Oferecida quando esta for entregue", and delivering it must offer that step
// (`nextFollowup`), as delivering any other task with a chain does (spec §22).
import { events, type Db } from '@rr/db';
import { localDate, type BoardAutomationBody } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { applyBoardAutomation } from '../commands/board-automation-apply.js';
import { executeCommand } from '../commands/bus.js';
import { userActor } from '../commands/users.js';
import {
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
const cookies = {} as Record<'admin' | 'member', string>;
type Who = keyof typeof cookies;

const spec = { boardId: '', deliveredId: '' };
const sprint = { boardId: '', deliveredId: '' };
let projectId = '';
const types = { spec: '', web: '', review: '', test: '' };

async function ok(who: Who, method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  const body = res.body === '' ? null : res.json();
  expect(res.statusCode, JSON.stringify(body)).toBeLessThan(300);
  return body;
}

function dayFromToday(days: number): string {
  return localDate(new Date(t.clock.now().getTime() + days * 86_400_000), 'America/Sao_Paulo');
}

function rule(): BoardAutomationBody {
  return {
    name: 'Especificação pronta → Sprint',
    isEnabled: true,
    triggerStageId: spec.deliveredId,
    taskTypeId: types.spec,
    targetMode: 'current_sprint',
    targetNameStem: 'Sprint',
    targetBoardId: null,
    createdTypeId: types.web,
    missingEstimatePolicy: 'create_and_warn',
  };
}

/** A spec task delivered on its board, and the task the rule created from it on the sprint. */
async function ruleCreatedTask(
  title: string,
  { changeSteps, tagIds }: { changeSteps?: string[]; tagIds?: string[] } = {},
) {
  const saved = await ok('admin', 'POST', `/boards/${spec.boardId}/automations`, rule());
  const source = await ok('member', 'POST', '/tasks', {
    boardId: spec.boardId,
    projectId,
    title,
    typeId: types.spec,
  });
  if (tagIds) await ok('member', 'PUT', `/tasks/${source.number}/tags`, { tagIds });
  if (changeSteps) {
    await ok('member', 'PUT', `/tasks/${source.number}/planned-steps/${saved.id}`, {
      typeIds: changeSteps,
    });
  }
  await ok('member', 'POST', `/tasks/${source.number}/move`, { stageId: spec.deliveredId });
  const [moved] = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, source.id), eq(events.type, 'task.moved')));
  const { result } = await executeCommand(
    db,
    { actor: userActor(admin), now: t.clock.now(), causationId: moved!.id, automationId: saved.id },
    applyBoardAutomation,
    { automationId: saved.id, taskId: source.id, triggerEventId: moved!.id },
  );
  const [made] = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, result!.createdTaskId!), eq(events.type, 'task.created')));
  const number = (made!.payload as any).after.number as number;
  return ok('member', 'GET', `/tasks/${number}`);
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  for (const [who, user] of Object.entries({ admin, member }))
    cookies[who as Who] = await loginAs(app, user);

  for (const [key, name] of [
    ['spec', 'Especificação'],
    ['web', 'Implementação Web'],
    ['review', 'Revisar o código'],
    ['test', 'Testar funcionalidade'],
  ] as const)
    types[key] = (await ok('admin', 'POST', '/task-types', { name })).id;
  const client = await ok('admin', 'POST', '/clients', { name: 'Cliente Exemplo' });
  projectId = (await ok('admin', 'POST', '/projects', { clientId: client.id, name: 'Portal' })).id;

  spec.boardId = (
    await ok('admin', 'POST', '/boards', { name: 'Especificação', memberIds: [member.id] })
  ).id;
  spec.deliveredId = (
    await ok('admin', 'POST', `/boards/${spec.boardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).id;
  sprint.boardId = (
    await ok('admin', 'POST', '/boards', {
      name: 'Sprint 161',
      isSprint: true,
      sprintStartsOn: dayFromToday(-2),
      sprintEndsOn: dayFromToday(9),
      memberIds: [member.id],
    })
  ).id;
  sprint.deliveredId = (
    await ok('admin', 'POST', `/boards/${sprint.boardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).id;
  await ok('admin', 'PUT', `/boards/${sprint.boardId}/chain-rules`, {
    rules: [
      {
        triggerTypeId: types.web,
        followups: [
          { typeId: types.review, maxDurationMinutes: null },
          { typeId: types.test, maxDurationMinutes: null },
        ],
      },
    ],
  });
});

afterAll(async () => {
  await t?.close();
});

describe('delivering a task a board rule created on another board', () => {
  test('offers its chain’s next step, from the target board’s chain', async () => {
    const made = await ruleCreatedTask('Tela de login');
    expect(made.chain.followups.map((step: any) => step.typeName)).toEqual([
      'Revisar o código',
      'Testar funcionalidade',
    ]);

    const delivered = await ok('member', 'POST', `/tasks/${made.number}/move`, {
      stageId: sprint.deliveredId,
    });

    expect(delivered.nextFollowup?.typeName).toBe('Revisar o código');
  });

  test('offers its chain’s next step when the steps were changed on the source task', async () => {
    const made = await ruleCreatedTask('Tela de cadastro', { changeSteps: [types.test] });

    const delivered = await ok('member', 'POST', `/tasks/${made.number}/move`, {
      stageId: sprint.deliveredId,
    });

    expect(delivered.nextFollowup?.typeName).toBe('Testar funcionalidade');
  });
});

// Bug 2026-12-15 (owner: "creating a chained task STILL isn't putting the tag from the original task
// into the new one"): chain steps and clones had taken the tags since 2026-12-14, but not the task a
// rule creates on another board, so neither did the review and the test made from it afterwards.
test('a task a board rule creates has its source’s tags, and so do its chain’s tasks', async () => {
  const cliente = await ok('admin', 'POST', '/tags', { name: 'Cliente' });
  const antiga = await ok('admin', 'POST', '/tags', { name: 'Antiga' });

  const made = await ruleCreatedTask('Tela com tags', { tagIds: [cliente.id, antiga.id] });
  const untagged = await ruleCreatedTask('Tela sem tags');

  const namesOf = (task: any) => task.tags.map((tag: any) => tag.name).sort();
  expect(namesOf(made)).toEqual(['Antiga', 'Cliente']);
  expect(namesOf(untagged)).toEqual([]);

  const { nextFollowup } = await ok('member', 'POST', `/tasks/${made.number}/move`, {
    stageId: sprint.deliveredId,
  });
  const review = await ok('member', 'POST', `/followups/${nextFollowup.id}/create`);
  expect(namesOf(await ok('member', 'GET', `/tasks/${review.number}`))).toEqual([
    'Antiga',
    'Cliente',
  ]);
});
