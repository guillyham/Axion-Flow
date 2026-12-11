// Route catalogue: boards, their stages, people, teams, rules and the numbers shown on them.
// Requests that change a board work on a new copy of the shared board (same people), so the
// shared board stays as every other request expects it.
// Outcomes columns: admin, member, guest, follower, bot, stranger (see route-case.ts).
import { outcomes, route, type RouteCase } from './route-case.js';
import { boardAutomationBody, unique } from './world.js';

const api = (file: string) => `apps/api/src/${file}`;

export const boardRoutes: RouteCase[] = [
  route(
    'GET /api/v1/boards',
    [api('routes/boards-tasks.test.ts')],
    async () => ({ url: '/boards' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/boards?limit=0' }) },
  ),
  route(
    'POST /api/v1/boards',
    [api('routes/boards-tasks.test.ts'), api('routes/permission-matrix.test.ts')],
    async () => ({ url: '/boards', payload: { name: unique('Quadro') } }),
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'GET /api/v1/boards/:id',
    [api('routes/boards-tasks.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PATCH /api/v1/boards/:id',
    [api('routes/board-admin.test.ts')],
    async (w) => ({ url: `/boards/${(await w.make.board()).id}`, payload: { isLocked: true } }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/boards/:id',
    [api('routes/board-admin.test.ts')],
    async (w) => ({ url: `/boards/${(await w.make.board()).id}` }),
    outcomes('204 403 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/boards/:id/people',
    [api('routes/board-teams.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/people` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/boards/:id/task-counts',
    [api('routes/board-paging.test.ts'), api('routes/board-filter-fields.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/task-counts` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: async (w) => ({ url: `/boards/${w.board.id}/task-counts?urgent=talvez` }) },
  ),
  route(
    'GET /api/v1/boards/:id/blocked-task-count',
    [api('routes/description-requirements.regression.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/blocked-task-count` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/boards/:id/blocked-tasks',
    [api('routes/board-blocked-tasks.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/blocked-tasks` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/boards/:id/charts',
    [api('routes/board-charts.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/charts` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/boards/:id/capacity',
    [api('routes/sprint-capacity.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/capacity` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/boards/:id/sprint-participants',
    [api('routes/sprint-capacity.test.ts')],
    async (w) => ({
      url: `/boards/${(await w.make.board()).id}/sprint-participants`,
      payload: { userIds: [w.users.member.id] },
    }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/boards/:id/sprint-participants/:userId',
    [api('routes/sprint-capacity.test.ts')],
    async (w) => {
      const board = await w.make.board();
      await w.admin('PUT', `/boards/${board.id}/sprint-participants`, {
        userIds: [w.users.member.id],
      });
      return {
        url: `/boards/${board.id}/sprint-participants/${w.users.member.id}`,
        payload: { isCountedInCapacity: false },
      };
    },
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'GET /api/v1/boards/:id/time',
    [api('routes/time.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/time` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/boards/:id/members',
    [api('routes/boards-tasks.test.ts'), api('routes/permission-matrix.test.ts')],
    async (w) => ({
      url: `/boards/${(await w.make.board()).id}/members`,
      payload: { userId: (await w.make.person()).id },
    }),
    outcomes('201 403 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/boards/:id/members/:userId',
    [api('routes/board-admin.test.ts')],
    async (w) => {
      const person = await w.make.person();
      const board = await w.make.board([person.id]);
      return { url: `/boards/${board.id}/members/${person.id}` };
    },
    outcomes('204 403 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/boards/:id/teams',
    [api('routes/board-teams.test.ts')],
    async (w) => ({
      url: `/boards/${(await w.make.board()).id}/teams`,
      payload: { teamId: await w.make.team() },
    }),
    outcomes('201 403 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/boards/:id/teams/:teamId',
    [api('routes/board-teams.test.ts')],
    async (w) => {
      const board = await w.make.board();
      const teamId = await w.make.team();
      await w.admin('POST', `/boards/${board.id}/teams`, { teamId });
      return { url: `/boards/${board.id}/teams/${teamId}` };
    },
    outcomes('204 403 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/stages',
    [api('importer/runrunit-import.test.ts')],
    async () => ({ url: '/stages' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/boards/:id/stages',
    [api('routes/boards-tasks.test.ts')],
    async (w) => {
      const board = await w.make.board();
      return {
        url: `/boards/${board.id}/stages`,
        payload: { name: unique('Etapa'), before: board.deliveredId },
      };
    },
    outcomes('201 403 403 404 403 404'),
  ),
  route(
    'PATCH /api/v1/stages/:id',
    [api('routes/boards-tasks.test.ts')],
    async (w) => ({ url: `/stages/${await w.make.stage()}`, payload: { name: unique('Etapa') } }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/stages/:id',
    [api('routes/boards-tasks.test.ts')],
    async (w) => ({ url: `/stages/${await w.make.stage()}` }),
    outcomes('204 403 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/stages/:id/organize',
    [api('routes/stage-organize.test.ts')],
    async (w) => ({ url: `/stages/${w.board.backlogId}/organize`, payload: { order: ['urgent'] } }),
    outcomes('200 200 403 404 403 404'),
  ),
  route(
    'GET /api/v1/boards/:id/chain-rules',
    [api('routes/chain-rules.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/chain-rules` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/boards/:id/chain-rules',
    [api('routes/chain-rules.test.ts')],
    async (w) => ({
      url: `/boards/${(await w.make.board()).id}/chain-rules`,
      payload: { rules: [] },
    }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'GET /api/v1/boards/:id/column-rules',
    [api('routes/column-rules.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/column-rules` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/boards/:id/column-rules',
    [api('routes/column-rules.test.ts')],
    async (w) => ({
      url: `/boards/${w.board.id}/column-rules`,
      payload: {
        stageId: await w.make.stage(),
        requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
        taskTypeIds: null,
      },
    }),
    outcomes('201 403 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/column-rules/:id',
    [api('routes/column-rules.test.ts')],
    async (w) => ({
      url: `/column-rules/${await w.make.columnRule()}`,
      payload: {
        stageId: await w.make.stage(),
        requirement: { kind: 'description_text', text: 'Passos para testar' },
        taskTypeIds: null,
      },
    }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/column-rules/:id',
    [api('routes/column-rules.test.ts')],
    async (w) => ({ url: `/column-rules/${await w.make.columnRule()}` }),
    outcomes('200 403 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/boards/:id/automations/copy',
    [api('routes/column-rules.test.ts')],
    async (w) => ({
      url: `/boards/${(await w.make.board()).id}/automations/copy`,
      payload: { fromBoardId: w.board.id, mode: 'add' },
    }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'GET /api/v1/boards/:id/automations',
    [api('routes/board-automations.test.ts')],
    async (w) => ({ url: `/boards/${w.board.id}/automations` }),
    outcomes('200 200 200 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/boards/:id/automations',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/boards/${w.board.id}/automations`,
      payload: boardAutomationBody(w.taskTypeId, w.board.id, await w.make.stage()),
    }),
    outcomes('201 403 403 404 403 404'),
  ),
  route(
    'POST /api/v1/boards/:id/automations/preview',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/boards/${w.board.id}/automations/preview`,
      payload: { rule: boardAutomationBody(w.taskTypeId, w.board.id, w.board.deliveredId) },
    }),
    outcomes('200 200 200 404 403 404'),
  ),
  route(
    'PUT /api/v1/board-automations/:id',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/board-automations/${await w.make.boardAutomation()}`,
      payload: boardAutomationBody(w.taskTypeId, w.board.id, await w.make.stage()),
    }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'PUT /api/v1/board-automations/:id/enabled',
    [api('routes/board-automations.test.ts')],
    async (w) => ({
      url: `/board-automations/${await w.make.boardAutomation()}/enabled`,
      payload: { isEnabled: false },
    }),
    outcomes('200 403 403 404 403 404'),
  ),
  route(
    'DELETE /api/v1/board-automations/:id',
    [api('routes/board-automations.test.ts')],
    async (w) => ({ url: `/board-automations/${await w.make.boardAutomation()}` }),
    outcomes('200 403 403 404 403 404'),
    { invalid: 'takes no input' },
  ),
];
