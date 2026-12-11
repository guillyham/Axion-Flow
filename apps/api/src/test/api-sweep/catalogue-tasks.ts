// Route catalogue: tasks and what belongs to them (followers, comments, files, tags, time, the
// description lock, chains), task types and tags. Each request works on a new task of the shared
// board. Outcomes columns: admin, member, guest, follower, bot, stranger (see route-case.ts).
import { randomUUID } from 'node:crypto';
import { outcomes, route, type RouteCase } from './route-case.js';
import { multipart, unique, type Caller, type World } from './world.js';

const api = (file: string) => `apps/api/src/${file}`;

/** A new task of the shared board, assigned to the caller when the caller is one of its people. */
async function ownTask(w: World, caller: Caller): Promise<number> {
  const isOnBoard = caller === 'admin' || caller === 'member' || caller === 'guest';
  return w.make.task(isOnBoard ? { assigneeIds: [w.users[caller].id] } : {});
}

export const taskRoutes: RouteCase[] = [
  route(
    'GET /api/v1/tasks',
    [api('routes/boards-tasks.test.ts'), api('routes/board-paging.test.ts')],
    async (w) => ({ url: `/tasks?boardId=${w.board.id}` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: async () => ({ url: '/tasks?limit=0' }) },
  ),
  route(
    'GET /api/v1/tasks/cards',
    [api('routes/task-cards.test.ts')],
    async (w) => ({ url: `/tasks/cards?boardId=${w.board.id}` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: async () => ({ url: '/tasks/cards?limit=0' }) },
  ),
  route(
    'GET /api/v1/tasks/rows',
    [api('routes/task-rows.test.ts')],
    async (w) => ({ url: `/tasks/rows?boardId=${w.board.id}` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: async () => ({ url: '/tasks/rows?limit=0' }) },
  ),
  route(
    'GET /api/v1/tasks/count',
    [api('routes/person-tasks.regression.test.ts')],
    async (w) => ({ url: `/tasks/count?boardIds=${w.board.id}` }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/tasks/count?urgent=talvez' }) },
  ),
  route(
    'GET /api/v1/tasks/table',
    [api('routes/company-lists.test.ts')],
    async () => ({ url: '/tasks/table?filter=open' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/tasks/table?page=0' }) },
  ),
  route(
    'GET /api/v1/tasks/filter-options',
    [api('routes/task-filter-options.regression.test.ts')],
    async () => ({ url: '/tasks/filter-options' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/tasks/filter-options?scope=universo' }) },
  ),
  route(
    'GET /api/v1/task-links',
    [api('routes/task-links.test.ts')],
    async (w) => ({ url: `/task-links?search=Tarefa&boardId=${w.board.id}` }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/task-links?isOpen=talvez' }) },
  ),
  route(
    'POST /api/v1/tasks',
    [api('routes/boards-tasks.test.ts'), api('routes/tasks-a1.test.ts')],
    async (w) => ({
      url: '/tasks',
      payload: { boardId: w.board.id, projectId: w.projectId, title: unique('Tarefa') },
    }),
    outcomes('201 201 403 404 403 404'),
  ),
  route(
    'GET /api/v1/tasks/:number',
    [api('routes/boards-tasks.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'PATCH /api/v1/tasks/:number',
    [api('routes/boards-tasks.test.ts'), api('routes/tasks-estimates.test.ts')],
    async (w, caller) => ({
      url: `/tasks/${await ownTask(w, caller)}`,
      payload: { isUrgent: true },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/tasks/:number',
    [api('routes/tasks-a1.test.ts')],
    async (w, caller) => ({ url: `/tasks/${await ownTask(w, caller)}` }),
    outcomes('204 204 403 404 403 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/move',
    [api('routes/boards-tasks.test.ts')],
    async (w, caller) => ({
      url: `/tasks/${await ownTask(w, caller)}/move`,
      payload: { stageId: w.board.workingId },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'POST /api/v1/tasks/bulk',
    [api('routes/bulk.test.ts')],
    async (w, caller) => ({
      url: '/tasks/bulk',
      payload: {
        numbers: [await ownTask(w, caller)],
        action: { kind: 'setUrgent', isUrgent: true },
      },
    }),
    outcomes('200 200 403 200 403 200'),
  ),
  route(
    'POST /api/v1/tasks/:number/clone',
    [api('routes/clone.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.task()}/clone`,
      payload: { boardId: w.board.id, stageId: w.board.backlogId },
    }),
    outcomes('201 201 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/followups/:id/planned-assignee',
    [api('routes/followups.test.ts')],
    async (w) => ({
      url: `/followups/${(await w.make.taskWithFollowup()).followupId}/planned-assignee`,
      payload: { userId: null },
    }),
    outcomes('204 204 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/tasks/:number/chain-steps',
    [api('routes/chain-steps.test.ts')],
    async (w) => ({
      url: `/tasks/${(await w.make.taskWithFollowup()).number}/chain-steps`,
      payload: { steps: [] },
    }),
    outcomes('204 204 403 404 403 404'),
  ),
  route(
    // No rule waits on the task, so whoever may write it gets 409 (rule-offers.test.ts runs Criar).
    'POST /api/v1/tasks/:number/rule-tasks/:automationId',
    [api('routes/rule-offers.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.task()}/rule-tasks/01JZZZZZZZZZZZZZZZZZZZZZZZ`,
    }),
    outcomes('409 409 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/tasks/:number/chain-enabled',
    [api('routes/chain-switch.test.ts')],
    async (w) => ({
      url: `/tasks/${(await w.make.taskWithFollowup()).number}/chain-enabled`,
      payload: { isEnabled: false },
    }),
    outcomes('204 204 403 404 403 404'),
  ),
  route(
    'POST /api/v1/followups/:id/create',
    [api('routes/followups.test.ts')],
    async (w) => ({ url: `/followups/${(await w.make.taskWithFollowup()).followupId}/create` }),
    outcomes('201 201 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/tasks/:number/reopen-options',
    [api('routes/reopen-policy.regression.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.deliveredTask()}/reopen-options` }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'GET /api/v1/tasks/:number/log',
    [api('routes/task-log.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/log` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'GET /api/v1/tasks/:number/planning',
    [api('routes/board-automations.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.plannedTask()}/planning` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'PUT /api/v1/tasks/:number/planned-estimates/:typeId',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.plannedTask()}/planned-estimates/${w.taskTypeId}`,
      payload: { estimateMinutes: 120 },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/tasks/:number/planned-assignees/:typeId',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.plannedTask()}/planned-assignees/${w.taskTypeId}`,
      payload: { userId: null },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/tasks/:number/planned-targets/:automationId',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.plannedTask()}/planned-targets/${await w.make.plannedRule()}`,
      payload: { boardId: null },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/tasks/:number/planned-projects/:automationId',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.plannedTask()}/planned-projects/${await w.make.plannedRule()}`,
      payload: { projectId: null },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/tasks/:number/planned-titles/:automationId',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.plannedTask()}/planned-titles/${await w.make.plannedRule()}`,
      payload: { title: null },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/tasks/:number/planned-steps/:automationId',
    [api('routes/planned-steps.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.plannedTask()}/planned-steps/${await w.make.plannedRule()}`,
      payload: { typeIds: [] },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'GET /api/v1/tasks/:number/history',
    [api('routes/task-history.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/history` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'GET /api/v1/tasks/:number/description-edit',
    [api('routes/api-sweep-gaps.test.ts'), api('routes/description-edit.regression.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/description-edit` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/description-edit',
    [api('routes/api-sweep-gaps.test.ts'), api('routes/description-edit.regression.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.task()}/description-edit`,
      payload: { leaseId: randomUUID() },
    }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/description-edit/heartbeat',
    [api('routes/api-sweep-gaps.test.ts'), api('routes/description-edit.regression.test.ts')],
    async (w, caller) => {
      const number = await w.make.task();
      const leaseId = await w.make.descriptionLease(caller, number);
      return { url: `/tasks/${number}/description-edit/heartbeat`, payload: { leaseId } };
    },
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/description-edit/release',
    [api('routes/api-sweep-gaps.test.ts'), api('routes/description-edit.regression.test.ts')],
    async (w, caller) => {
      const number = await w.make.task();
      const leaseId = await w.make.descriptionLease(caller, number);
      return { url: `/tasks/${number}/description-edit/release`, payload: { leaseId } };
    },
    outcomes('204 204 403 404 403 404'),
  ),
  route(
    'GET /api/v1/tasks/:number/followers',
    [api('routes/task-followers.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/followers` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/followers',
    [api('routes/task-followers.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.task()}/followers`,
      payload: { userId: (await w.make.person()).id },
    }),
    outcomes('201 201 403 404 403 404'),
  ),
  route(
    'PATCH /api/v1/tasks/:number/followers/:userId',
    [api('routes/task-follower-edit.test.ts'), api('routes/permission-matrix.test.ts')],
    async (w) => {
      const number = await w.make.task();
      const person = await w.make.person();
      await w.admin('POST', `/tasks/${number}/followers`, { userId: person.id });
      return { url: `/tasks/${number}/followers/${person.id}`, payload: { canEdit: true } };
    },
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/tasks/:number/followers/:userId',
    [api('routes/task-followers.test.ts')],
    async (w) => {
      const number = await w.make.task();
      const person = await w.make.person();
      await w.admin('POST', `/tasks/${number}/followers`, { userId: person.id });
      return { url: `/tasks/${number}/followers/${person.id}` };
    },
    outcomes('204 204 403 404 403 404'),
  ),
  // Compartilhar: the sender shares a task of the shared board with a new person, who becomes a
  // follower (they see no board). Guests and the read-only bot may not share.
  route(
    'GET /api/v1/tasks/:number/share-people',
    [api('routes/task-shares.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/share-people` }),
    outcomes('200 200 404 404 200 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/shares',
    [api('routes/task-shares.test.ts')],
    async (w) => {
      const number = await w.make.task();
      const person = await w.make.person();
      return {
        url: `/tasks/${number}/shares`,
        payload: { userIds: [person.id], note: 'Dá uma olhada', addAsFollowers: true },
      };
    },
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/shares/opened',
    [api('routes/task-shares.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/shares/opened` }),
    outcomes('204 204 204 404 403 404'),
    { invalid: 'bad number' },
  ),
  route(
    'POST /api/v1/tasks/:number/opened',
    [api('routes/recent-tasks.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/opened` }),
    // Nobody learns whether the task exists or is theirs to see: the stranger gets 204 too.
    outcomes('204 204 204 204 403 204'),
    { invalid: 'bad number' },
  ),
  route(
    'GET /api/v1/people/followable',
    [api('routes/task-followers.test.ts')],
    async () => ({ url: '/people/followable' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/tasks/:number/comments',
    [api('routes/comments.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/comments` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/comments',
    [api('routes/comments.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.task()}/comments`,
      payload: { body: 'Pronto para revisão' },
    }),
    outcomes('201 201 403 404 403 404'),
  ),
  route(
    'PATCH /api/v1/comments/:id',
    [api('routes/comments.test.ts')],
    async (w) => ({ url: `/comments/${await w.make.comment()}`, payload: { body: 'Corrigido' } }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/comments/:id',
    [api('routes/comments.test.ts')],
    async (w) => ({ url: `/comments/${await w.make.comment()}` }),
    outcomes('204 403 403 404 403 404'),
    { invalid: async (w) => ({ url: `/comments/${await w.make.comment()}?scope=todos` }) },
  ),
  route(
    'GET /api/v1/tasks/:number/attachments',
    [api('routes/attachments.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/attachments` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/attachments',
    [api('routes/attachments.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.task()}/attachments`,
      raw: await multipart('file', { name: 'roteiro.sql', type: 'text/plain', data: 'select 1;' }),
    }),
    outcomes('201 201 403 404 403 404'),
  ),
  route(
    'GET /api/v1/attachments/:id/download',
    [api('routes/attachments.test.ts')],
    async (w) => ({ url: `/attachments/${await w.make.attachment()}/download` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input', binary: 'text/plain' },
  ),
  route(
    'DELETE /api/v1/attachments/:id',
    [api('routes/attachments.test.ts')],
    async (w) => ({ url: `/attachments/${await w.make.attachment()}` }),
    outcomes('204 403 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/task-types',
    [api('routes/task-types.test.ts')],
    async () => ({ url: '/task-types' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/task-types',
    [api('routes/task-types.test.ts')],
    async () => ({ url: '/task-types', payload: { name: unique('Tipo') } }),
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'PATCH /api/v1/task-types/:id',
    [api('routes/task-types.test.ts')],
    async (w) => {
      const type = await w.admin('POST', '/task-types', { name: unique('Tipo') });
      return { url: `/task-types/${type.id}`, payload: { shortName: 'TV' } };
    },
    outcomes('200 403 403 403 403 404'),
  ),
  route(
    'GET /api/v1/tags',
    [api('routes/tags.test.ts')],
    async () => ({ url: '/tags' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/tags',
    [api('routes/tags.test.ts')],
    async () => ({ url: '/tags', payload: { name: unique('etiqueta') } }),
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'PATCH /api/v1/tags/:id',
    [api('routes/tags.test.ts')],
    async (w) => {
      const tag = await w.admin('POST', '/tags', { name: unique('etiqueta') });
      return { url: `/tags/${tag.id}`, payload: { color: '#336699' } };
    },
    outcomes('200 403 403 403 403 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/tags',
    [api('routes/tags.test.ts')],
    async (w) => ({
      url: `/tasks/${await w.make.task()}/tags`,
      payload: { name: unique('etiqueta nova') },
    }),
    outcomes('201 201 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/tasks/:number/tags',
    [api('routes/tags.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/tags`, payload: { tagIds: [w.tagId] } }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/timer/start',
    [api('routes/time.test.ts'), api('routes/timer-shift.regression.test.ts')],
    async (w, caller) => ({ url: `/tasks/${await ownTask(w, caller)}/timer/start`, payload: {} }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'POST /api/v1/tasks/:number/timer/pause',
    [api('routes/time.test.ts'), api('routes/timer-shift.regression.test.ts')],
    async (w, caller) => {
      const number = await ownTask(w, caller);
      await w.call(caller, 'POST', `/tasks/${number}/timer/start`, { payload: {} });
      return { url: `/tasks/${number}/timer/pause` };
    },
    outcomes('200 200 200 404 403 404'),
  ),
  route(
    'GET /api/v1/me/timer',
    [api('routes/time.test.ts')],
    async () => ({ url: '/me/timer' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/tasks/:number/time',
    [api('routes/time.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/time` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'GET /api/v1/tasks/time',
    [api('routes/time.test.ts')],
    async (w) => ({ url: `/tasks/time?numbers=${await w.make.task()}` }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/tasks/time?numbers=talvez' }) },
  ),
  route(
    'GET /api/v1/tasks/:number/time/days',
    [api('routes/time-daily.regression.test.ts')],
    async (w) => ({ url: `/tasks/${await w.make.task()}/time/days` }),
    outcomes('200 200 200 404 200 404'),
  ),
  route(
    'GET /api/v1/time-entries',
    [api('routes/time.test.ts')],
    async () => ({ url: '/time-entries?from=2026-11-01&to=2026-11-30' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'no query' },
  ),
  route(
    'POST /api/v1/tasks/:number/time-entries',
    [api('routes/time.test.ts')],
    async (w, caller) => ({
      url: `/tasks/${await ownTask(w, caller)}/time-entries`,
      payload: { workedOn: '2026-11-30', durationSeconds: 900 },
    }),
    outcomes('201 201 403 404 403 404'),
  ),
  route(
    'PATCH /api/v1/time-entries/:id',
    [api('routes/time.test.ts')],
    async (w) => ({
      url: `/time-entries/${await w.make.timeEntry()}`,
      payload: { note: 'Revisão' },
    }),
    // The guest sees the task but not the admin who logged the time: a hidden person is a 404.
    outcomes('200 403 404 404 403 404'),
  ),
  route(
    'DELETE /api/v1/time-entries/:id',
    [api('routes/time.test.ts')],
    async (w) => ({ url: `/time-entries/${await w.make.timeEntry()}` }),
    // The guest sees the task but not the admin who logged the time: a hidden person is a 404.
    outcomes('204 403 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/justification-reasons',
    [api('routes/justification-reasons.test.ts')],
    async () => ({ url: '/justification-reasons' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/justification-reasons?includeArchived=talvez' }) },
  ),
  route(
    'POST /api/v1/justification-reasons',
    [api('routes/justification-reasons.test.ts')],
    async () => ({ url: '/justification-reasons', payload: { name: unique('motivo') } }),
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'PATCH /api/v1/justification-reasons/:id',
    [api('routes/justification-reasons.test.ts')],
    async (w) => {
      const reason = await w.admin('POST', '/justification-reasons', { name: unique('motivo') });
      return {
        url: `/justification-reasons/${reason.id}`,
        payload: { name: unique('motivo renomeado') },
      };
    },
    outcomes('200 403 403 403 403 404'),
  ),
  route(
    'PUT /api/v1/justification-reasons/order',
    [api('routes/justification-reasons.test.ts')],
    async (w) => {
      await w.admin('POST', '/justification-reasons', { name: unique('motivo') });
      const { items } = await w.admin('GET', '/justification-reasons');
      return {
        url: '/justification-reasons/order',
        payload: { reasonIds: items.map((reason: { id: string }) => reason.id).reverse() },
      };
    },
    // The stranger's own list is another company's: these ids are not its active reasons.
    outcomes('200 403 403 403 403 409'),
  ),
  route(
    'GET /api/v1/me/time-justifications',
    [api('routes/time.test.ts')],
    async () => ({ url: '/me/time-justifications?from=2026-11-01&to=2026-11-30' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'no query' },
  ),
  route(
    'POST /api/v1/me/time-justifications',
    [api('routes/time.test.ts')],
    async () => ({
      url: '/me/time-justifications',
      payload: { workedOn: '2026-11-27', details: 'Treinamento' },
    }),
    outcomes('200 200 403 200 403 200'),
  ),
];
