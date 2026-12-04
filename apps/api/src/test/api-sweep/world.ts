// The world the API sweep runs in (apps/api/src/routes/api-sweep.test.ts): two companies, the six
// kinds of caller the permission matrix compares, and factories that make a fresh thing for each
// request, so a request that changes or deletes its target never spoils the next caller's try.
//
// Everything is made through the API or through commands, as the app itself does.
import { randomUUID } from 'node:crypto';
import { taskTypes } from '@rr/db';
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../../commands/bus.js';
import { systemActor } from '../../commands/companies.js';
import {
  claimWebhookDelivery,
  enqueueWebhookDelivery,
  finishWebhookAttempt,
} from '../../commands/webhook-deliveries.js';
import { createNotifications } from '../../commands/notifications.js';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../helpers.js';

/**
 * Who calls. `follower` is a member who sees no board at all and follows one task on a board of
 * its own, so everything of the shared board is invisible to it. `stranger` is the admin of
 * another company. `bot` is a read-only integration account, a member of the shared board.
 */
export const CALLERS = ['admin', 'member', 'guest', 'follower', 'bot', 'stranger'] as const;
export type Caller = (typeof CALLERS)[number];

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type SweepRequest = {
  url: string;
  payload?: unknown;
  /** A body that is not JSON (multipart uploads), with its content type. */
  raw?: { body: Buffer; contentType: string };
  headers?: Record<string, string>;
};

export type Reply = { status: number; body: any };

type Stages = { backlogId: string; workingId: string; deliveredId: string };

export type World = {
  t: TestApp;
  app: FastifyInstance;
  users: Record<Exclude<Caller, 'bot'>, TestUser> & { bot: { id: string } };
  /** What each caller sends to authenticate: a session cookie, or the bot's profile pair. */
  credentials: Record<Caller, Record<string, string>>;
  /** Calls `/api/v1<path>` as one of the callers. */
  call(
    caller: Caller,
    method: Method,
    path: string,
    request?: Omit<SweepRequest, 'url'>,
  ): Promise<Reply>;
  /** Calls as the company A admin and fails the test unless the answer is 2xx. */
  admin(method: Method, path: string, payload?: unknown): Promise<any>;
  /** Board of company A that member, guest and bot belong to (not follower, not stranger). */
  board: { id: string } & Stages;
  /** member, guest and bot: the people of the shared board, for copies of it. */
  sharedMemberIds: string[];
  /** The task `follower` follows, on a board only the admin sees. */
  followedTaskNumber: number;
  clientId: string;
  projectId: string;
  taskTypeId: string;
  /** A type a chain may use as a follow-up ("Revisão"). */
  chainableTypeId: string;
  tagId: string;
  teamId: string;
  make: Factories;
};

type Factories = ReturnType<typeof factories>;

export async function buildWorld(): Promise<World> {
  const t = await buildTestApp();
  const { app } = t;
  const companyA = await seedCompany(t.db, { name: 'Empresa Varredura' });
  const companyB = await seedCompany(t.db, { name: 'Outra Empresa' });
  const { admin, member } = companyA;
  const guest = await createTestUser(t.db, admin, { role: 'guest', name: 'Gina Convidada' });
  const follower = await createTestUser(t.db, admin, { role: 'member', name: 'Fábio Seguidor' });
  const stranger = companyB.admin;

  const cookies: Partial<Record<Caller, string>> = {};
  for (const [caller, user] of Object.entries({ admin, member, guest, follower, stranger })) {
    cookies[caller as Caller] = await loginAs(app, user);
  }

  async function rawCall(
    headers: Record<string, string>,
    method: Method,
    path: string,
    request: Omit<SweepRequest, 'url'> = {},
  ): Promise<Reply> {
    const res = await app.inject({
      method,
      url: `/api/v1${path}`,
      headers: {
        ...headers,
        ...(request.raw ? { 'content-type': request.raw.contentType } : {}),
        ...request.headers,
      },
      ...(request.raw
        ? { payload: request.raw.body }
        : request.payload === undefined
          ? {}
          : { payload: request.payload as object }),
    });
    const isJson = String(res.headers['content-type'] ?? '').includes('json');
    return { status: res.statusCode, body: isJson && res.body !== '' ? res.json() : res.body };
  }

  async function adminCall(method: Method, path: string, payload?: unknown): Promise<any> {
    const res = await rawCall({ cookie: cookies.admin! }, method, path, { payload });
    if (res.status >= 300) {
      throw new Error(`setup ${method} ${path} failed: ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res.body;
  }

  const bot = await adminCall('POST', '/integrations/bots', { name: 'Robô da varredura' });
  const botHeaders = {
    'app-key': bot.credentials.appKey as string,
    'user-token': bot.credentials.userToken as string,
  };

  const board = await newBoard(adminCall, 'Quadro compartilhado', [member.id, guest.id, bot.id]);
  const hiddenBoard = await newBoard(adminCall, 'Quadro do seguidor', []);
  // Every task belongs to a project, so the project comes before the first task.
  const client = await adminCall('POST', '/clients', { name: 'Cliente da varredura' });
  const project = await adminCall('POST', '/projects', {
    clientId: client.id,
    name: 'Projeto da varredura',
  });
  const followed = await adminCall('POST', '/tasks', {
    boardId: hiddenBoard.id,
    projectId: project.id,
    title: 'Tarefa seguida',
  });
  await adminCall('POST', `/tasks/${followed.number}/followers`, { userId: follower.id });

  const taskType = await adminCall('POST', '/task-types', { name: 'Tipo da varredura' });
  // No route marks a type chainable yet (the importer does); seeded the way followups.test.ts does.
  const [chainableType] = await t.db
    .insert(taskTypes)
    .values({ companyId: admin.companyId, name: 'Revisão', shortName: 'REV', isChainable: true })
    .returning();
  const tag = await adminCall('POST', '/tags', { name: 'etiqueta-varredura' });
  const team = await adminCall('POST', '/teams', { name: 'Equipe da varredura' });

  const credentials = {
    admin: { cookie: cookies.admin! },
    member: { cookie: cookies.member! },
    guest: { cookie: cookies.guest! },
    follower: { cookie: cookies.follower! },
    stranger: { cookie: cookies.stranger! },
    bot: botHeaders,
  };

  const world: World = {
    t,
    app,
    credentials,
    users: { admin, member, guest, follower, stranger, bot: { id: bot.id } },
    call: (caller, method, path, request) => rawCall(credentials[caller], method, path, request),
    admin: adminCall,
    board,
    sharedMemberIds: [member.id, guest.id, bot.id],
    followedTaskNumber: followed.number,
    clientId: client.id,
    projectId: project.id,
    taskTypeId: taskType.id,
    chainableTypeId: chainableType!.id,
    tagId: tag.id,
    teamId: team.id,
    make: undefined as unknown as Factories,
  };
  world.make = factories(world);
  return world;
}

async function newBoard(
  adminCall: World['admin'],
  name: string,
  memberIds: string[],
): Promise<{ id: string } & Stages> {
  const board = await adminCall('POST', '/boards', { name, memberIds });
  const detail = await adminCall('GET', `/boards/${board.id}`);
  // A new board has only its backlog; the sweep adds a working and a done column.
  const backlogId = detail.stages[0].id as string;
  const working = await adminCall('POST', `/boards/${board.id}/stages`, {
    name: 'Fazendo',
    timeBehaviour: 'counting',
    after: backlogId,
  });
  const delivered = await adminCall('POST', `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
    after: working.id,
  });
  return { id: board.id, backlogId, workingId: working.id, deliveredId: delivered.id };
}

let sequence = 0;
/** A name no other call of this run uses. */
export const unique = (prefix: string) => `${prefix} ${++sequence}`;

/** A multipart/form-data body, as a browser's FormData sends it. */
export async function multipart(
  field: string,
  file: { name: string; type: string; data: Buffer | string },
): Promise<{ body: Buffer; contentType: string }> {
  const form = new FormData();
  form.append(field, new Blob([file.data], { type: file.type }), file.name);
  const request = new Request('http://localhost/', { method: 'POST', body: form });
  return {
    body: Buffer.from(await request.arrayBuffer()),
    contentType: request.headers.get('content-type')!,
  };
}

/** The smallest valid PNG: one transparent pixel. */
export const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** Fresh things of company A, made by its admin unless said otherwise. */
function factories(world: World) {
  const { admin, board } = world;
  let plannedRuleId: string | null = null;
  const system = () => ({
    actor: systemActor(world.users.admin.companyId),
    now: world.t.clock.now(),
  });

  return {
    async task(opts: { stageId?: string; assigneeIds?: string[] } = {}): Promise<number> {
      const task = await admin('POST', '/tasks', {
        boardId: board.id,
        projectId: world.projectId,
        title: unique('Tarefa da varredura'),
        ...(opts.assigneeIds ? { assigneeIds: opts.assigneeIds } : {}),
      });
      if (opts.stageId)
        await admin('POST', `/tasks/${task.number}/move`, { stageId: opts.stageId });
      return task.number;
    },
    async deliveredTask(): Promise<number> {
      return this.task({ stageId: board.deliveredId });
    },
    async taskWithFollowup(): Promise<{ number: number; followupId: string }> {
      const task = await admin('POST', '/tasks', {
        boardId: board.id,
        projectId: world.projectId,
        title: unique('Tarefa com sequência'),
        followups: [{ typeId: world.chainableTypeId }],
      });
      return { number: task.number, followupId: task.chain.followups[0].id };
    },
    /** A new board with the shared board's people (member, guest, bot), plus `extra`. */
    async board(extra: string[] = []): Promise<{ id: string } & Stages> {
      return newBoard(admin, unique('Quadro da varredura'), [...world.sharedMemberIds, ...extra]);
    },
    async stage(): Promise<string> {
      const stage = await admin('POST', `/boards/${board.id}/stages`, {
        name: unique('Etapa'),
        before: board.deliveredId,
      });
      return stage.id;
    },
    async comment(taskNumber?: number): Promise<string> {
      const number = taskNumber ?? (await this.task());
      const comment = await admin('POST', `/tasks/${number}/comments`, { body: 'Comentário' });
      return comment.id;
    },
    async attachment(): Promise<string> {
      const number = await this.task();
      const res = await world.call('admin', 'POST', `/tasks/${number}/attachments`, {
        raw: await multipart('file', { name: 'nota.txt', type: 'text/plain', data: 'conteúdo' }),
      });
      if (res.status !== 201) throw new Error(`attachment setup: ${res.status}`);
      return res.body.id;
    },
    async timeEntry(): Promise<string> {
      const number = await this.task();
      const entry = await admin('POST', `/tasks/${number}/time-entries`, {
        workedOn: '2026-11-30',
        durationSeconds: 1800,
      });
      return entry.id;
    },
    async columnRule(): Promise<string> {
      const stageId = await this.stage();
      // The answer is the board's whole list of rules; the new one is the rule of the new stage.
      const rules = await admin('POST', `/boards/${board.id}/column-rules`, {
        stageId,
        requirement: { kind: 'description_text', text: 'Critérios' },
        taskTypeIds: null,
      });
      return rules.items.find((rule: { stageId: string }) => rule.stageId === stageId).id;
    },
    /** A board rule "Criar em outro quadro" on the shared board, creating there too. */
    async boardAutomation(): Promise<string> {
      const rule = await admin('POST', `/boards/${board.id}/automations`, {
        ...boardAutomationBody(world.taskTypeId, board.id),
        triggerStageId: await this.stage(),
      });
      return rule.id;
    },
    /** The one board rule the planned tasks share, made the first time it is asked for. */
    async plannedRule(): Promise<string> {
      plannedRuleId ??= await this.boardAutomation();
      return plannedRuleId;
    },
    /**
     * A task of the shared board that a board rule applies to, so it has Planejamento rows (the
     * sweep type, created by one rule made the first time).
     */
    async plannedTask(): Promise<number> {
      await this.plannedRule();
      const task = await admin('POST', '/tasks', {
        boardId: board.id,
        projectId: world.projectId,
        title: unique('Tarefa planejada'),
        typeId: world.taskTypeId,
      });
      return task.number;
    },
    async team(): Promise<string> {
      return (await admin('POST', '/teams', { name: unique('Equipe') })).id;
    },
    async person(role: 'member' | 'guest' = 'member'): Promise<TestUser> {
      return createTestUser(world.t.db, world.users.admin, { role });
    },
    async holiday(): Promise<string> {
      sequence += 1;
      const day = String((sequence % 27) + 1).padStart(2, '0');
      const holiday = await admin('POST', '/holidays', {
        name: unique('Feriado'),
        holidayOn: `2027-03-${day}`,
      });
      return holiday.id;
    },
    async timeOff(userId: string): Promise<string> {
      const timeOff = await admin('POST', `/users/${userId}/time-off`, {
        startsOn: '2027-01-04',
        endsOn: '2027-01-05',
      });
      return timeOff.id;
    },
    async profile(): Promise<string> {
      return (await admin('POST', '/permission-profiles', { name: unique('Perfil') })).id;
    },
    async bot(): Promise<string> {
      return (await admin('POST', '/integrations/bots', { name: unique('Robô') })).id;
    },
    async customReport(): Promise<string> {
      const report = await admin('POST', '/reports/custom', {
        name: unique('Relatório'),
        sql: 'SELECT name FROM report_people',
      });
      return report.id;
    },
    async webhook(): Promise<string> {
      const hook = await admin('POST', '/integrations/webhooks', {
        name: unique('Gancho'),
        url: 'https://hooks.example.com/rr',
        botUserId: world.users.bot.id,
        eventTypes: ['task.created'],
      });
      return hook.id;
    },
    /** A webhook with one delivery that failed, so it may be retried. */
    async failedDelivery(): Promise<{ webhookId: string; deliveryId: string }> {
      const webhookId = await this.webhook();
      world.t.clock.advance(1000);
      await this.task();
      const { rows } = await world.t.db.execute<{ id: string }>(
        latestEventOfType(world.users.admin.companyId, 'task.created'),
      );
      const event = rows[0];
      const { result: deliveryId } = await executeCommand(
        world.t.db,
        system(),
        enqueueWebhookDelivery,
        {
          webhookId,
          eventId: event!.id,
        },
      );
      const { result: claimed } = await executeCommand(
        world.t.db,
        system(),
        claimWebhookDelivery,
        {},
      );
      await executeCommand(world.t.db, system(), finishWebhookAttempt, {
        id: claimed!.id,
        attemptToken: claimed!.attemptToken,
        status: 'failed',
        nextAttemptAt: world.t.clock.now(),
        lastStatusCode: 500,
        lastError: 'http_status',
      });
      return { webhookId, deliveryId: deliveryId! };
    },
    async apiToken(): Promise<string> {
      const token = await admin('POST', '/api-tokens', { kind: 'personal', name: unique('Token') });
      return token.id;
    },
    async automation(caller: Caller): Promise<string> {
      const owner = caller === 'bot' || caller === 'stranger' ? 'admin' : caller;
      const res = await world.call(owner, 'POST', '/me/automations', {
        payload: automationBody(world.tagId),
      });
      if (res.status !== 201) throw new Error(`automation setup: ${res.status}`);
      return res.body.id;
    },
    /** A notification for the caller (company A's admin for bot and stranger). */
    async notification(caller: Caller): Promise<string> {
      const recipient = caller === 'bot' || caller === 'stranger' ? 'admin' : caller;
      // The follower sees only its followed task; the others get a task assigned to them.
      const number =
        recipient === 'follower'
          ? world.followedTaskNumber
          : await this.task({ assigneeIds: [world.users[recipient].id] });
      const task = await admin('GET', `/tasks/${number}`);
      const { result } = await executeCommand(world.t.db, system(), createNotifications, {
        sourceEventId: newId(),
        items: [
          {
            userId: world.users[recipient].id,
            kind: 'assigned',
            taskId: task.id,
            actorId: world.users.admin.id,
            data: {},
          },
        ],
      });
      return result[0]!.id;
    },
    async errorGroup(): Promise<string> {
      await admin('POST', '/error-reports', {
        kind: 'browser_error',
        message: unique('Falha da varredura'),
        path: '/quadros',
      });
      const groups = await admin('GET', '/error-groups');
      return groups.items[0].id;
    },
    /** A lease on the task's description, taken by the caller when it may (else unused). */
    async descriptionLease(caller: Caller, number: number): Promise<string> {
      const leaseId = randomUUID();
      await world.call(caller, 'POST', `/tasks/${number}/description-edit`, {
        payload: { leaseId },
      });
      return leaseId;
    },
    /**
     * Headers for a new person with the caller's role and company, logged in now: for requests
     * that end or change the caller's own session (log out, change password) without touching
     * the session the rest of the sweep uses. The bot keeps its own credentials.
     */
    async sessionLike(caller: Caller): Promise<Record<string, string>> {
      if (caller === 'bot') return {};
      const role = caller === 'stranger' ? 'admin' : world.users[caller].role;
      const creator = caller === 'stranger' ? world.users.stranger : world.users.admin;
      const person = await createTestUser(world.t.db, creator, { role });
      return { cookie: await loginAs(world.app, person) };
    },
  };
}

export function automationBody(tagId: string) {
  return {
    name: unique('Automação'),
    description: 'Marca a tarefa',
    isEnabled: true,
    trigger: 'timer_started',
    conditions: { boardId: null, projectId: null, taskTypeId: null },
    actions: [{ kind: 'add_tags', tagIds: [tagId] }],
  };
}

/**
 * A board rule "Criar em outro quadro" that creates a task of `typeId` on `targetBoardId`, for any
 * task entering the shared board's Entregue (callers set another column when they need a new rule).
 */
export function boardAutomationBody(typeId: string, targetBoardId: string, triggerStageId = '') {
  return {
    name: unique('Regra do quadro'),
    isEnabled: true,
    triggerStageId,
    taskTypeId: null,
    targetMode: 'fixed_board',
    targetNameStem: null,
    targetBoardId,
    createdTypeId: typeId,
    missingEstimatePolicy: 'create_and_warn',
  };
}

/** The newest event of a type: what an outbox handler would hand to webhook delivery. */
function latestEventOfType(companyId: string, type: string) {
  return sql`SELECT id FROM events WHERE company_id = ${companyId} AND type = ${type}
             ORDER BY seq DESC LIMIT 1`;
}
