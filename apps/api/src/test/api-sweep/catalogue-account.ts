// Route catalogue: the system routes, signing in and out, the caller's own account ("Meu perfil"),
// notifications, search, the error registry, e-mail settings, imports and the integration endpoints.
// Outcomes columns: admin, member, guest, follower, bot, stranger (see route-case.ts).
import { TEST_PASSWORD } from '../helpers.js';
import { outcomes, route, type RouteCase, type UncalledRoute } from './route-case.js';
import {
  automationBody,
  multipart,
  ONE_PIXEL_PNG,
  unique,
  type Caller,
  type World,
} from './world.js';

const api = (file: string) => `apps/api/src/${file}`;

/** The login of a caller, for routes that act on a username. */
function usernameOf(w: World, caller: Caller): string {
  return caller === 'bot' ? 'robo-sem-senha' : w.users[caller].username;
}

const MCP_INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'varredura', version: '1' },
  },
};

let photoUploaded = false;
/** The member's profile photo, uploaded once, so `GET /users/:id/photo` has one to send. */
async function memberWithPhoto(w: World): Promise<string> {
  if (!photoUploaded) {
    const res = await w.call('member', 'PUT', '/me/photo', {
      raw: await multipart('file', { name: 'eu.png', type: 'image/png', data: ONE_PIXEL_PNG }),
    });
    if (res.status !== 200) throw new Error(`photo setup: ${res.status}`);
    photoUploaded = true;
  }
  return w.users.member.id;
}

export const accountRoutes: RouteCase[] = [
  route(
    'GET /api/v1/health',
    [api('http/core.test.ts')],
    async () => ({ url: '/health' }),
    outcomes('200 200 200 200 200 200'),
    { isPublic: true, invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/auth/login',
    [api('auth/auth.test.ts')],
    async (w, caller) => ({
      url: '/auth/login',
      payload: { username: usernameOf(w, caller), password: TEST_PASSWORD },
    }),
    outcomes('204 204 204 204 403 204'),
    { isPublic: true },
  ),
  route(
    'POST /api/v1/auth/logout',
    [api('auth/auth.test.ts')],
    async (w, caller) => ({ url: '/auth/logout', headers: await w.make.sessionLike(caller) }),
    outcomes('204 204 204 204 403 204'),
    { isPublic: true, invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/auth/me',
    [api('routes/my-profile.test.ts'), api('auth/auth.test.ts')],
    async () => ({ url: '/auth/me' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/me/profile',
    [api('routes/my-profile.test.ts')],
    async () => ({ url: '/me/profile' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'PATCH /api/v1/me/profile',
    [api('routes/my-profile.test.ts')],
    async () => ({ url: '/me/profile', payload: { timeZone: 'America/Sao_Paulo' } }),
    outcomes('200 200 200 200 403 200'),
  ),
  route(
    'PATCH /api/v1/me/preferences',
    [api('routes/me.test.ts')],
    async () => ({ url: '/me/preferences', payload: { theme: 'dark' } }),
    outcomes('200 200 200 200 403 200'),
  ),
  route(
    'PUT /api/v1/me/photo',
    [api('routes/my-profile.test.ts')],
    async () => ({
      url: '/me/photo',
      raw: await multipart('file', { name: 'eu.png', type: 'image/png', data: ONE_PIXEL_PNG }),
    }),
    outcomes('200 200 200 200 403 200'),
  ),
  route(
    'DELETE /api/v1/me/photo',
    [api('routes/my-profile.test.ts')],
    async () => ({ url: '/me/photo' }),
    outcomes('200 200 200 200 403 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/users/:id/photo',
    [api('routes/api-sweep-gaps.test.ts')],
    async (w) => ({ url: `/users/${await memberWithPhoto(w)}/photo` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input', binary: 'image/png' },
  ),
  route(
    'POST /api/v1/me/password',
    [api('routes/my-profile.test.ts')],
    async (w, caller) => ({
      url: '/me/password',
      headers: await w.make.sessionLike(caller),
      payload: { currentPassword: TEST_PASSWORD, newPassword: 'senha-nova-da-varredura-1' },
    }),
    outcomes('204 204 204 204 403 204'),
  ),
  route(
    'POST /api/v1/me/api-credentials',
    [api('routes/profile-api-credentials.regression.test.ts')],
    async () => ({ url: '/me/api-credentials', payload: {} }),
    outcomes('200 200 200 200 403 200'),
  ),
  route(
    'POST /api/v1/me/api-credentials/regenerate',
    [api('routes/profile-api-credentials.regression.test.ts')],
    async () => ({ url: '/me/api-credentials/regenerate', payload: {} }),
    outcomes('200 200 200 200 403 200'),
  ),
  route(
    'GET /api/v1/me/board-favourites',
    [api('routes/board-favourites.test.ts')],
    async () => ({ url: '/me/board-favourites' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/me/board-favourites/:boardId',
    [api('routes/board-favourites.test.ts')],
    async (w) => ({ url: `/me/board-favourites/${w.board.id}` }),
    outcomes('204 204 204 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'DELETE /api/v1/me/board-favourites/:boardId',
    [api('routes/board-favourites.test.ts')],
    async (w) => ({ url: `/me/board-favourites/${w.board.id}` }),
    outcomes('204 204 204 204 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/me/task-priorities',
    [api('routes/task-priorities.test.ts')],
    async () => ({ url: '/me/task-priorities' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/me/task-priorities',
    [api('routes/task-priorities.test.ts')],
    async () => ({ url: '/me/task-priorities', payload: { taskNumbers: [] } }),
    outcomes('200 200 200 200 403 200'),
  ),
  route(
    'GET /api/v1/me/recent-tasks',
    [api('routes/recent-tasks.test.ts')],
    async () => ({ url: '/me/recent-tasks' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'DELETE /api/v1/me/recent-tasks',
    [api('routes/recent-tasks.test.ts')],
    async () => ({ url: '/me/recent-tasks' }),
    outcomes('204 204 204 204 403 204'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/me/automations',
    [api('routes/personal-automations.regression.test.ts')],
    async () => ({ url: '/me/automations' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/me/automations',
    [api('routes/personal-automations.regression.test.ts')],
    async (w) => ({ url: '/me/automations', payload: automationBody(w.tagId) }),
    outcomes('201 201 201 201 403 404'),
  ),
  route(
    'PUT /api/v1/me/automations/:id',
    [api('routes/personal-automations.regression.test.ts')],
    async (w, caller) => ({
      url: `/me/automations/${await w.make.automation(caller)}`,
      payload: automationBody(w.tagId),
    }),
    outcomes('200 200 200 200 403 404'),
  ),
  route(
    'POST /api/v1/me/automations/simulate',
    [api('routes/personal-automations.regression.test.ts')],
    async (w) => ({
      url: '/me/automations/simulate',
      payload: { rule: automationBody(w.tagId), taskNumber: await w.make.task() },
    }),
    outcomes('200 200 200 404 403 404'),
  ),
  route(
    'DELETE /api/v1/me/automations/:id',
    [api('routes/personal-automations.regression.test.ts')],
    async (w, caller) => ({ url: `/me/automations/${await w.make.automation(caller)}` }),
    outcomes('200 200 200 200 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/notifications',
    [api('routes/notifications.test.ts')],
    async () => ({ url: '/notifications?unread=true' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/notifications?limit=0' }) },
  ),
  route(
    'POST /api/v1/notifications/:id/read',
    [api('routes/notifications.test.ts')],
    async (w, caller) => ({ url: `/notifications/${await w.make.notification(caller)}/read` }),
    outcomes('200 200 200 200 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/notifications/read-all',
    [api('routes/notifications.test.ts')],
    async () => ({ url: '/notifications/read-all' }),
    outcomes('204 204 204 204 403 204'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/search',
    [api('routes/search.test.ts')],
    async () => ({ url: '/search?q=varredura' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'no query' },
  ),
  route(
    'GET /api/v1/search/tasks',
    [api('routes/search-page.test.ts')],
    async () => ({ url: '/search/tasks?q=varredura' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'no query' },
  ),
  route(
    'GET /api/v1/ask',
    [api('routes/ask.test.ts')],
    async () => ({ url: '/ask?q=quem%20entregou%20a%20tarefa%201' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'no query' },
  ),
  route(
    'POST /api/v1/error-reports',
    [api('routes/error-reports.test.ts')],
    async () => ({
      url: '/error-reports',
      payload: { kind: 'browser_error', message: unique('Erro da varredura'), path: '/quadros' },
    }),
    outcomes('204 204 204 204 403 204'),
  ),
  route(
    'POST /api/v1/error-reports/problem',
    [api('routes/error-reports.test.ts')],
    async () => ({
      url: '/error-reports/problem',
      payload: { note: unique('O quadro não abre'), path: '/quadros' },
    }),
    outcomes('200 200 200 200 403 200'),
  ),
  route(
    'POST /api/v1/slow-loads',
    [api('routes/slow-loads.test.ts')],
    async () => ({
      url: '/slow-loads',
      payload: {
        page: '/quadros',
        appBuild: null,
        inBackground: false,
        loads: [
          {
            kind: 'frozen',
            path: null,
            startedMsAgo: 2000,
            ms: 1500,
            phases: null,
            protocol: null,
            bytes: null,
          },
        ],
      },
    }),
    outcomes('204 204 204 204 403 204'),
  ),
  route(
    'GET /api/v1/error-groups',
    [api('routes/error-reports.test.ts')],
    async () => ({ url: '/error-groups?status=open' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: async () => ({ url: '/error-groups?status=perdido' }) },
  ),
  route(
    'GET /api/v1/activity-log',
    [api('routes/activity-log.test.ts')],
    async () => ({ url: '/activity-log?action=taskDeleted' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: async () => ({ url: '/activity-log?sort=aleatorio' }) },
  ),
  route(
    'GET /api/v1/error-groups/export',
    [api('routes/error-reports.test.ts')],
    async () => ({ url: '/error-groups/export' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: async () => ({ url: '/error-groups/export?sort=aleatorio' }) },
  ),
  route(
    'GET /api/v1/error-groups/:id',
    [api('routes/error-reports.test.ts')],
    async (w) => ({ url: `/error-groups/${await w.make.errorGroup()}` }),
    outcomes('200 404 404 404 404 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PATCH /api/v1/error-groups/:id',
    [api('routes/error-reports.test.ts')],
    async (w) => ({
      url: `/error-groups/${await w.make.errorGroup()}`,
      payload: { status: 'resolved' },
    }),
    outcomes('200 404 404 404 403 404'),
  ),
  route(
    'GET /api/v1/company/email-settings',
    [api('routes/email-settings.test.ts')],
    async () => ({ url: '/company/email-settings' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/company/email-settings',
    [api('routes/email-settings.test.ts')],
    async () => ({
      url: '/company/email-settings',
      payload: {
        isEnabled: false,
        host: 'smtp.example.com',
        port: 587,
        security: 'starttls',
        username: null,
        senderName: 'Axion Flow',
        senderAddress: 'avisos@example.com',
        replyToAddress: null,
      },
    }),
    outcomes('200 404 404 404 403 200'),
  ),
  route(
    // The sweep never reaches a mail server: with sending off, the admin gets the refusal.
    // email-settings.test.ts sends through its fake SMTP server.
    'POST /api/v1/company/email-settings/test',
    [api('routes/email-settings.test.ts')],
    async () => ({ url: '/company/email-settings/test', payload: { to: 'teste@example.com' } }),
    outcomes('200 404 404 404 403 200'),
  ),
  route(
    'GET /api/v1/company/backups',
    [api('routes/backups.test.ts')],
    async () => ({ url: '/company/backups' }),
    // Every backup route takes a browser session: the bot is refused whatever its profile.
    outcomes('200 404 404 404 403 200'),
    { invalid: 'takes no input' },
  ),
  // The sweep has no restore program, so for administrators too these are not there.
  route(
    'GET /api/v1/company/backups/restore',
    [api('routes/restore.test.ts')],
    async () => ({ url: '/company/backups/restore' }),
    outcomes('404 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/company/backups/restore',
    [api('routes/restore.test.ts')],
    async () => ({
      url: '/company/backups/restore',
      payload: { fileName: 'axion-flow-backup-2026-12-16-1020.tar', sizeBytes: 1024 },
    }),
    outcomes('404 404 404 404 403 404'),
  ),
  route(
    'PUT /api/v1/company/backups/restore/:id/pieces',
    [api('routes/restore.test.ts')],
    async () => ({ url: '/company/backups/restore/01SWEEPNORESTORE/pieces?offset=0' }),
    outcomes('404 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/company/backups/restore/:id/check',
    [api('routes/restore.test.ts')],
    async () => ({
      url: '/company/backups/restore/01SWEEPNORESTORE/check',
      payload: {
        publicKey: `age1${'q'.repeat(58)}`,
        fileKeys: [{ part: 'database.dump.age', fileKey: 'AAAAAAAAAAAAAAAAAAAAAA==' }],
      },
    }),
    outcomes('404 404 404 404 403 404'),
  ),
  route(
    'POST /api/v1/company/backups/restore/:id/start',
    [api('routes/restore.test.ts')],
    async () => ({
      url: '/company/backups/restore/01SWEEPNORESTORE/start',
      payload: { includesDatabase: true, includesFiles: true, confirmation: 'RESTAURAR' },
    }),
    outcomes('404 404 404 404 403 404'),
  ),
  route(
    'DELETE /api/v1/company/backups/restore/:id',
    [api('routes/restore.test.ts')],
    async () => ({ url: '/company/backups/restore/01SWEEPNORESTORE' }),
    outcomes('404 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/company/backups/settings',
    [api('routes/backups.test.ts')],
    async () => ({
      url: '/company/backups/settings',
      payload: {
        isEnabled: false,
        scheduleWeekDays: ['monday'],
        scheduleTimeOfDay: '02:30',
        keepBackupCount: 14,
        includesDatabase: true,
        includesFiles: true,
      },
    }),
    outcomes('200 404 404 404 403 200'),
  ),
  route(
    'POST /api/v1/company/backups/destinations',
    [api('routes/backups.test.ts')],
    async () => ({
      url: '/company/backups/destinations',
      payload: {
        kind: 'sftp',
        name: 'Servidor SFTP',
        isEnabled: false,
        secret: 'not-a-real-password',
        sftpHost: 'sftp.example.com',
        sftpPort: 22,
        sftpUsername: 'backup',
        sftpFolder: null,
        sftpAuthentication: 'password',
      },
    }),
    outcomes('201 404 404 404 403 201'),
  ),
  route(
    // The sweep never connects anywhere: a link-local address is refused before any traffic.
    'POST /api/v1/company/backups/destinations/test',
    [api('routes/backups.test.ts')],
    async () => ({
      url: '/company/backups/destinations/test',
      payload: {
        kind: 'sftp',
        secret: 'not-a-real-password',
        sftpHost: '169.254.169.254',
        sftpPort: 22,
        sftpUsername: 'backup',
        sftpFolder: null,
        sftpAuthentication: 'password',
      },
    }),
    outcomes('200 404 404 404 403 200'),
  ),
  route(
    'PUT /api/v1/company/backups/destinations/:id',
    [api('routes/backups.test.ts')],
    async () => ({
      url: '/company/backups/destinations/01SWEEPNODESTINATION',
      payload: {
        kind: 'sftp',
        name: 'Servidor SFTP',
        isEnabled: false,
        sftpHost: 'sftp.example.com',
        sftpPort: 22,
        sftpUsername: 'backup',
        sftpFolder: null,
        sftpAuthentication: 'password',
      },
    }),
    outcomes('404 404 404 404 403 404'),
  ),
  route(
    'DELETE /api/v1/company/backups/destinations/:id',
    [api('routes/backups.test.ts')],
    async () => ({ url: '/company/backups/destinations/01SWEEPNODESTINATION' }),
    outcomes('404 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    // No key is saved in the sweep's company, so the administrator is told to save one first.
    'POST /api/v1/company/backups/runs',
    [api('routes/backups.test.ts')],
    async () => ({ url: '/company/backups/runs' }),
    outcomes('422 404 404 404 403 422'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/company/backups/runs/:id/download',
    [api('routes/backups.test.ts')],
    async () => ({ url: '/company/backups/runs/01SWEEPNORUN/download' }),
    outcomes('404 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'DELETE /api/v1/company/backups/runs/:id',
    [api('routes/backups.test.ts')],
    async () => ({ url: '/company/backups/runs/01SWEEPNORUN' }),
    outcomes('404 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    // No worker ever ran on the sweep's backups folder, so it has no id: nothing to turn on here.
    'POST /api/v1/company/backups/installation',
    [api('routes/backups.test.ts')],
    async () => ({ url: '/company/backups/installation' }),
    outcomes('409 404 404 404 403 409'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/company/imports',
    [api('routes/imports.test.ts')],
    async () => ({ url: '/company/imports' }),
    // The bot calls with its App-Key / User-Token pair: imports need a browser session.
    outcomes('200 404 404 404 403 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/company/imports/runrunit',
    [api('routes/imports.test.ts')],
    async () => ({ url: '/company/imports/runrunit' }),
    outcomes('200 404 404 404 403 200'),
    { invalid: 'takes no input' },
  ),
  route(
    // The sweep never reaches Runrun.it: the test app's import cannot connect, so an
    // administrator's start is refused after the credentials check. imports.test.ts runs real
    // imports against the fake Runrun.it.
    'POST /api/v1/company/imports/runrunit',
    [api('routes/imports.test.ts')],
    async () => ({
      url: '/company/imports/runrunit',
      payload: {
        appKey: 'chave-da-varredura',
        userToken: 'token-da-varredura',
        stages: ['users'],
        boards: null,
        refresh: false,
        initialPassword: null,
      },
    }),
    outcomes('422 404 404 404 403 422'),
  ),
  route(
    // No import is going during the sweep: Parar has nothing to stop.
    'POST /api/v1/company/imports/stop',
    [api('routes/imports.test.ts')],
    async () => ({ url: '/company/imports/stop' }),
    outcomes('409 404 404 404 403 409'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/api-tokens',
    [api('auth/auth.test.ts'), api('auth/token-scopes.regression.test.ts')],
    async () => ({ url: '/api-tokens' }),
    // The bot calls with its App-Key / User-Token pair: managing tokens needs a browser session.
    outcomes('200 200 200 200 403 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/api-tokens',
    [api('auth/auth.test.ts'), api('auth/token-scopes.regression.test.ts')],
    async () => ({ url: '/api-tokens', payload: { kind: 'personal', name: unique('Token') } }),
    outcomes('201 201 201 201 403 201'),
  ),
  route(
    'DELETE /api/v1/api-tokens/:id',
    [api('auth/auth.test.ts'), api('auth/token-scopes.regression.test.ts')],
    async (w) => ({ url: `/api-tokens/${await w.make.apiToken()}` }),
    outcomes('204 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/mcp/identity',
    [api('routes/api-sweep-gaps.test.ts')],
    async () => ({ url: '/mcp/identity' }),
    outcomes('404 404 404 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/mcp',
    [api('routes/mcp.test.ts')],
    async () => ({
      url: '/mcp',
      headers: { accept: 'application/json, text/event-stream' },
      payload: MCP_INITIALIZE,
    }),
    outcomes('404 404 404 404 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/mcp',
    [api('routes/mcp.test.ts'), api('routes/mcp-bounds.regression.test.ts')],
    // POST only: a bot's GET would open a stream, so it is refused at once.
    async () => ({ url: '/mcp' }),
    outcomes('404 404 404 404 405 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'DELETE /api/v1/mcp',
    [api('routes/api-sweep-gaps.test.ts'), api('routes/mcp-bounds.regression.test.ts')],
    // Stateless: there is no session to end.
    async () => ({ url: '/mcp' }),
    outcomes('404 404 404 404 405 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/integrations/bots',
    [api('routes/integrations.test.ts')],
    async () => ({ url: '/integrations/bots' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/integrations/bots',
    [api('routes/integrations.test.ts'), api('auth/token-scopes.regression.test.ts')],
    async () => ({ url: '/integrations/bots', payload: { name: unique('Robô') } }),
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'GET /api/v1/integrations/bots/:id',
    [api('routes/integrations.test.ts')],
    async (w) => ({ url: `/integrations/bots/${await w.make.bot()}` }),
    outcomes('200 404 404 404 404 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'DELETE /api/v1/integrations/bots/:id',
    [api('routes/integrations.test.ts')],
    async (w) => ({ url: `/integrations/bots/${await w.make.bot()}` }),
    outcomes('204 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/integrations/webhooks',
    [api('routes/integrations.test.ts')],
    async () => ({ url: '/integrations/webhooks' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/integrations/webhooks/bots',
    [api('routes/webhook-bot-choice.regression.test.ts')],
    async () => ({ url: '/integrations/webhooks/bots' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/integrations/webhooks',
    [api('routes/integrations.test.ts')],
    async (w) => ({
      url: '/integrations/webhooks',
      payload: {
        name: unique('Gancho'),
        url: 'https://hooks.example.com/rr',
        botUserId: w.users.bot.id,
        eventTypes: ['task.created'],
      },
    }),
    outcomes('201 403 403 403 403 404'),
  ),
  route(
    'PATCH /api/v1/integrations/webhooks/:id',
    [api('routes/integrations.test.ts')],
    async (w) => ({
      url: `/integrations/webhooks/${await w.make.webhook()}`,
      payload: { isActive: false },
    }),
    outcomes('200 404 404 404 403 404'),
  ),
  route(
    'DELETE /api/v1/integrations/webhooks/:id',
    [api('routes/integrations.test.ts')],
    async (w) => ({ url: `/integrations/webhooks/${await w.make.webhook()}` }),
    outcomes('204 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/integrations/webhooks/:id/deliveries',
    [api('routes/integrations.test.ts')],
    async (w) => ({ url: `/integrations/webhooks/${await w.make.webhook()}/deliveries` }),
    outcomes('200 404 404 404 404 404'),
    {
      invalid: async (w) => ({
        url: `/integrations/webhooks/${await w.make.webhook()}/deliveries?limit=0`,
      }),
    },
  ),
  route(
    'POST /api/v1/integrations/webhooks/:id/deliveries/:deliveryId/retry',
    [api('routes/api-sweep-gaps.test.ts'), api('routes/integrations.test.ts')],
    async (w) => {
      const { webhookId, deliveryId } = await w.make.failedDelivery();
      return {
        url: `/integrations/webhooks/${webhookId}/deliveries/${deliveryId}/retry`,
        payload: {},
      };
    },
    outcomes('204 404 404 404 403 404'),
    {
      invalid: async (w) => {
        const { webhookId, deliveryId } = await w.make.failedDelivery();
        return {
          url: `/integrations/webhooks/${webhookId}/deliveries/${deliveryId}/retry`,
          payload: { now: true },
        };
      },
    },
  ),
];

/** Routes outside `/api/v1` that only serve the API's documentation. */
export const documentationRoutes: UncalledRoute[] = [
  'GET /api/docs',
  'GET /api/docs/static/index.html',
  'GET /api/docs/static/swagger-initializer.js',
  'GET /api/docs/json',
  'GET /api/docs/yaml',
  'GET /api/docs/static/*',
  'GET /api/v1/openapi.json',
].map((key) => ({
  route: key as UncalledRoute['route'],
  tests: [api('routes/route-coverage.test.ts'), api('http/core.test.ts')],
  reason: 'Documentation served by @fastify/swagger: public, read-only, generated.',
}));
