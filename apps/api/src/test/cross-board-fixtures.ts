// A company with one board rule "Criar em outro quadro" (docs/features.md, Cross-board rules):
// tasks of type Especificação delivered on board Especificação create an Implementação Web task on
// board Sprint 161. The rule's saver is the admin. The spec writer sees only Especificação, the
// developer only Sprint 161, so a test can tell what each side may read. Everything goes through
// the HTTP API, as the app does, except the rule's run, which the worker would start.
import { events, tasks, type Db } from '@rr/db';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { applyBoardAutomation } from '../commands/board-automation-apply.js';
import { executeCommand } from '../commands/bus.js';
import { userActor } from '../commands/users.js';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from './helpers.js';

export type CrossBoardPerson = 'admin' | 'specWriter' | 'developer';
export type CrossBoardReply = { status: number; body: any; raw: Buffer };
export type CrossBoardTask = { id: string; number: number };

export type CrossBoardWorld = {
  t: TestApp;
  app: FastifyInstance;
  db: Db;
  admin: TestUser;
  specWriter: TestUser;
  developer: TestUser;
  specBoardId: string;
  sprintBoardId: string;
  /** The project every task here belongs to. */
  projectId: string;
  ruleId: string;
  call(
    who: CrossBoardPerson,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    payload?: object,
  ): Promise<CrossBoardReply>;
  /** A spec task on Especificação, written by the spec writer, with this description. */
  specTask(title: string, description?: string): Promise<CrossBoardTask>;
  /** Uploads an image file to the task as the spec writer; its attachment. */
  uploadImage(number: number, bytes: string): Promise<{ id: string }>;
  /** Delivers the spec task and runs the rule on it, as the worker would; the created task. */
  deliverAndRunRule(task: CrossBoardTask): Promise<CrossBoardTask>;
  close(): Promise<void>;
};

/** An `<img>` of the description editor showing the attachment, between two paragraphs. */
export function descriptionWithImage(attachmentId: string): string {
  return (
    '<p>Implementar o tipo de operação da entidade governamental.</p>' +
    `<img data-attachment-id="${attachmentId}" src="/api/v1/attachments/${attachmentId}/download" alt="tela">` +
    '<p>Ver o print acima.</p>'
  );
}

export async function createCrossBoardWorld(): Promise<CrossBoardWorld> {
  const t = await buildTestApp();
  const { app, db } = t;
  const { admin, member: specWriter } = await seedCompany(db);
  const developer = await createTestUser(db, admin, { role: 'member', name: 'Davi Dev' });
  const cookies: Record<CrossBoardPerson, string> = {
    admin: await loginAs(app, admin),
    specWriter: await loginAs(app, specWriter),
    developer: await loginAs(app, developer),
  };

  const call: CrossBoardWorld['call'] = async (who, method, path, payload) => {
    const res = await app.inject({
      method,
      url: `/api/v1${path}`,
      headers: { cookie: cookies[who] },
      ...(payload === undefined ? {} : { payload }),
    });
    const isJson = String(res.headers['content-type'] ?? '').startsWith('application/json');
    return { status: res.statusCode, body: isJson ? res.json() : null, raw: res.rawPayload };
  };
  const ok = async (
    who: CrossBoardPerson,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    payload?: object,
  ) => {
    const res = await call(who, method, path, payload);
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    return res.body;
  };

  const specType = (await ok('admin', 'POST', '/task-types', { name: 'Especificação' })).id;
  const webType = (await ok('admin', 'POST', '/task-types', { name: 'Implementação Web' })).id;
  const client = await ok('admin', 'POST', '/clients', { name: 'Cliente Exemplo' });
  const projectId = (
    await ok('admin', 'POST', '/projects', { clientId: client.id, name: 'Portal' })
  ).id;
  const specBoardId = (
    await ok('admin', 'POST', '/boards', { name: 'Especificação', memberIds: [specWriter.id] })
  ).id;
  const deliveredId = (
    await ok('admin', 'POST', `/boards/${specBoardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).id;
  const sprintBoardId = (
    await ok('admin', 'POST', '/boards', { name: 'Sprint 161', memberIds: [developer.id] })
  ).id;
  const ruleId = (
    await ok('admin', 'POST', `/boards/${specBoardId}/automations`, {
      name: 'Especificação pronta → Sprint',
      isEnabled: true,
      triggerStageId: deliveredId,
      taskTypeId: specType,
      targetMode: 'fixed_board',
      targetNameStem: null,
      targetBoardId: sprintBoardId,
      createdTypeId: webType,
      missingEstimatePolicy: 'create_and_warn',
    })
  ).id as string;

  return {
    t,
    app,
    db,
    admin,
    specWriter,
    developer,
    specBoardId,
    sprintBoardId,
    projectId,
    ruleId,
    call,
    async specTask(title, description) {
      return ok('specWriter', 'POST', '/tasks', {
        boardId: specBoardId,
        projectId,
        title,
        typeId: specType,
        ...(description === undefined ? {} : { description }),
      });
    },
    async uploadImage(number, bytes) {
      const body = new FormData();
      body.append('file', new Blob([bytes], { type: 'image/png' }), 'tela.png');
      const request = new Request('http://localhost/', { method: 'POST', body });
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/tasks/${number}/attachments`,
        headers: {
          cookie: cookies.specWriter,
          'content-type': request.headers.get('content-type')!,
        },
        payload: Buffer.from(await request.arrayBuffer()),
      });
      expect(res.statusCode).toBe(201);
      return res.json();
    },
    async deliverAndRunRule(task) {
      await ok('specWriter', 'POST', `/tasks/${task.number}/move`, { stageId: deliveredId });
      const [moved] = await db
        .select()
        .from(events)
        .where(and(eq(events.entityId, task.id), eq(events.type, 'task.moved')));
      const { result } = await executeCommand(
        db,
        {
          actor: userActor(admin),
          now: t.clock.now(),
          causationId: moved!.id,
          automationId: ruleId,
        },
        applyBoardAutomation,
        { automationId: ruleId, taskId: task.id, triggerEventId: moved!.id },
      );
      const [created] = await db
        .select({ id: tasks.id, number: tasks.number })
        .from(tasks)
        .where(eq(tasks.id, result!.createdTaskId!));
      return created!;
    },
    close: () => t.close(),
  };
}
