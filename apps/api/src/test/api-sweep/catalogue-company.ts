// Route catalogue: the company's people, profiles, teams, clients, projects, holidays, capacity
// and reports. Outcomes columns: admin, member, guest, follower, bot, stranger (see route-case.ts).
import { outcomes, route, type RouteCase } from './route-case.js';
import { unique, type World } from './world.js';

const api = (file: string) => `apps/api/src/${file}`;

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function workWeek() {
  return WEEKDAYS.map((weekday, index) => ({
    weekday,
    workMinutes: index < 5 ? 480 : 0,
    startsAt: null,
    endsAt: null,
    lunchStartsAt: null,
    lunchEndsAt: null,
  }));
}

const REPORT_PERIOD = { from: '2026-11-01', to: '2026-11-30' };

/** A new person of company A, for routes about someone else. */
async function personId(w: World): Promise<string> {
  return (await w.make.person()).id;
}

/** The member, on a new team: someone Equipes lists, so their lists can be asked for. */
async function overviewPersonId(w: World): Promise<string> {
  const userId = w.users.member.id;
  await w.admin('POST', `/teams/${await w.make.team()}/members`, { userId });
  return userId;
}

export const companyRoutes: RouteCase[] = [
  route(
    'GET /api/v1/users',
    [api('routes/users.test.ts'), api('routes/org.test.ts')],
    async () => ({ url: '/users?limit=20' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/users?limit=0' }) },
  ),
  route(
    'GET /api/v1/users/:id',
    [api('routes/users.test.ts')],
    async (w) => ({ url: `/users/${w.users.member.id}` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/users',
    [api('routes/org.test.ts'), api('routes/users.test.ts')],
    async () => {
      const username = unique('pessoa-varredura').replace(' ', '-');
      const payload = {
        username,
        name: 'Pessoa Nova',
        role: 'member',
        password: 'senha-inicial-123',
      };
      return { url: '/users', payload };
    },
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'PATCH /api/v1/users/:id',
    [api('routes/users.test.ts')],
    async (w) => ({ url: `/users/${await personId(w)}`, payload: { name: unique('Renomeada') } }),
    outcomes('200 403 404 403 403 404'),
  ),
  route(
    // Only install.sh's `admin` is ever deleted: anybody else is a 422 even for an admin.
    'DELETE /api/v1/users/:id',
    [api('commands/setup-account.test.ts')],
    async (w) => ({ url: `/users/${await personId(w)}` }),
    outcomes('422 403 404 403 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/users/:id/temporary-password',
    [api('routes/account-recovery.regression.test.ts')],
    async (w) => ({
      url: `/users/${await personId(w)}/temporary-password`,
      payload: { password: 'temporaria-da-varredura' },
    }),
    // Administrators only; the bot's profile pair is not a browser session.
    outcomes('204 403 403 403 403 404'),
  ),
  route(
    'DELETE /api/v1/users/:id/sessions',
    [api('routes/account-recovery.regression.test.ts')],
    async (w) => ({ url: `/users/${await personId(w)}/sessions` }),
    outcomes('204 403 403 403 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/users/:id/work-schedule',
    [api('routes/work-schedules.test.ts')],
    async (w) => ({ url: `/users/${w.users.member.id}/work-schedule` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/users/:id/work-schedule',
    [api('routes/work-schedules.test.ts')],
    async (w) => ({
      url: `/users/${await personId(w)}/work-schedule`,
      payload: { days: workWeek() },
    }),
    outcomes('200 403 404 403 403 404'),
  ),
  route(
    'GET /api/v1/users/:id/time-off',
    [api('routes/work-schedules.test.ts')],
    async (w) => ({ url: `/users/${w.users.member.id}/time-off` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/users/:id/time-off',
    [api('routes/work-schedules.test.ts')],
    async (w) => ({
      url: `/users/${await personId(w)}/time-off`,
      payload: { startsOn: '2027-02-01', endsOn: '2027-02-03' },
    }),
    outcomes('201 403 404 403 403 404'),
  ),
  route(
    'PATCH /api/v1/users/:id/time-off/:timeOffId',
    [api('routes/api-sweep-gaps.test.ts')],
    async (w) => {
      const id = await personId(w);
      return {
        url: `/users/${id}/time-off/${await w.make.timeOff(id)}`,
        payload: { note: 'Férias' },
      };
    },
    outcomes('200 403 404 403 403 404'),
  ),
  route(
    'DELETE /api/v1/users/:id/time-off/:timeOffId',
    [api('routes/work-schedules.test.ts')],
    async (w) => {
      const id = await personId(w);
      return { url: `/users/${id}/time-off/${await w.make.timeOff(id)}` };
    },
    outcomes('204 403 404 403 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/users/:id/capacity',
    [api('routes/sprint-capacity.test.ts'), api('routes/week-capacity.test.ts')],
    async (w) => ({ url: `/users/${w.users.member.id}/capacity` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/permission-profiles',
    [api('routes/permission-profiles.test.ts')],
    async () => ({ url: '/permission-profiles' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/permission-profiles',
    [api('routes/permission-profiles.test.ts')],
    async () => ({
      url: '/permission-profiles',
      payload: { name: unique('Perfil'), grants: ['tasks.create'] },
    }),
    outcomes('201 404 404 404 403 201'),
  ),
  route(
    'PATCH /api/v1/permission-profiles/:id',
    [api('routes/permission-profiles.test.ts')],
    async (w) => ({
      url: `/permission-profiles/${await w.make.profile()}`,
      payload: { description: 'Revisado' },
    }),
    outcomes('200 404 404 404 403 404'),
  ),
  route(
    'DELETE /api/v1/permission-profiles/:id',
    [api('routes/permission-profiles.test.ts')],
    async (w) => ({ url: `/permission-profiles/${await w.make.profile()}` }),
    outcomes('204 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/permission-profiles/:id/people',
    [api('routes/permission-profiles.test.ts')],
    async (w) => ({
      url: `/permission-profiles/${await w.make.profile()}/people`,
      payload: { userIds: [await personId(w)] },
    }),
    outcomes('200 404 404 404 403 404'),
  ),
  route(
    'GET /api/v1/teams',
    [api('routes/org.test.ts'), api('routes/teams.test.ts')],
    async () => ({ url: '/teams' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/teams?limit=0' }) },
  ),
  route(
    'GET /api/v1/teams/overview',
    [api('routes/team-overview.test.ts')],
    async () => ({ url: '/teams/overview' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/teams/overview/people',
    [api('routes/team-overview.test.ts')],
    async () => ({ url: '/teams/overview/people' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/teams/overview/capacity',
    [api('routes/team-overview.test.ts')],
    async () => ({ url: '/teams/overview/capacity' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/teams/overview/tasks',
    [api('routes/team-overview.test.ts')],
    async () => ({ url: '/teams/overview/tasks' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/teams/overview/people/:id/assigned',
    [api('routes/team-overview.test.ts')],
    async (w) => ({ url: `/teams/overview/people/${await overviewPersonId(w)}/assigned` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/teams/overview/people/:id/delivered',
    [api('routes/team-overview.test.ts')],
    async (w) => ({ url: `/teams/overview/people/${await overviewPersonId(w)}/delivered` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/teams',
    [api('routes/org.test.ts'), api('routes/team-admin.test.ts')],
    async () => ({ url: '/teams', payload: { name: unique('Equipe') } }),
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'PATCH /api/v1/teams/:id',
    [api('routes/teams.test.ts'), api('routes/team-admin.test.ts')],
    async (w) => ({ url: `/teams/${await w.make.team()}`, payload: { name: unique('Equipe') } }),
    outcomes('200 403 403 403 403 404'),
  ),
  route(
    'DELETE /api/v1/teams/:id',
    [api('routes/team-admin.test.ts')],
    async (w) => ({ url: `/teams/${await w.make.team()}` }),
    outcomes('204 403 403 403 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/teams/:id/members',
    [api('routes/org.test.ts'), api('routes/teams.test.ts')],
    async (w) => ({
      url: `/teams/${await w.make.team()}/members`,
      payload: { userId: await personId(w) },
    }),
    outcomes('201 403 403 403 403 404'),
  ),
  route(
    'DELETE /api/v1/teams/:id/members/:userId',
    [api('routes/teams.test.ts')],
    async (w) => {
      const teamId = await w.make.team();
      const userId = await personId(w);
      await w.admin('POST', `/teams/${teamId}/members`, { userId });
      return { url: `/teams/${teamId}/members/${userId}` };
    },
    outcomes('204 403 403 403 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/teams/:id/task-types',
    [api('routes/sprint-capacity.test.ts')],
    async (w) => ({ url: `/teams/${w.teamId}/task-types` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PUT /api/v1/teams/:id/task-types',
    [api('routes/sprint-capacity.test.ts'), api('routes/permission-matrix.test.ts')],
    async (w) => ({
      url: `/teams/${await w.make.team()}/task-types`,
      payload: { taskTypeIds: [w.taskTypeId] },
    }),
    outcomes('200 403 404 403 403 404'),
  ),
  route(
    'GET /api/v1/clients',
    [api('routes/org.test.ts')],
    async () => ({ url: '/clients' }),
    outcomes('200 200 404 200 200 200'),
    { invalid: async () => ({ url: '/clients?limit=0' }) },
  ),
  route(
    'GET /api/v1/clients/summaries',
    [api('routes/company-lists.test.ts')],
    async () => ({ url: '/clients/summaries?filter=active' }),
    outcomes('200 200 404 200 200 200'),
    { invalid: async () => ({ url: '/clients/summaries?page=0' }) },
  ),
  route(
    'GET /api/v1/clients/:id',
    [api('routes/company-lists.test.ts')],
    async (w) => ({ url: `/clients/${w.clientId}` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/clients',
    [api('routes/org.test.ts')],
    async () => ({ url: '/clients', payload: { name: unique('Cliente') } }),
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'PATCH /api/v1/clients/:id',
    [api('routes/org.test.ts')],
    async (w) => {
      const client = await w.admin('POST', '/clients', { name: unique('Cliente') });
      return { url: `/clients/${client.id}`, payload: { name: unique('Cliente') } };
    },
    outcomes('200 403 403 403 403 404'),
  ),
  route(
    'GET /api/v1/projects',
    [api('routes/org.test.ts')],
    async (w) => ({ url: `/projects?clientId=${w.clientId}` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: async () => ({ url: '/projects?limit=0' }) },
  ),
  route(
    'GET /api/v1/projects/summaries',
    [api('routes/project-pages.test.ts')],
    async () => ({ url: '/projects/summaries' }),
    outcomes('200 200 404 200 200 200'),
    { invalid: async () => ({ url: '/projects/summaries?pageSize=0' }) },
  ),
  route(
    'GET /api/v1/projects/:id',
    [api('routes/project-pages.test.ts')],
    async (w) => ({ url: `/projects/${w.projectId}` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/projects/:id/tasks',
    [api('routes/project-pages.test.ts')],
    async (w) => ({ url: `/projects/${w.projectId}/tasks` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: async (w) => ({ url: `/projects/${w.projectId}/tasks?page=0` }) },
  ),
  route(
    'GET /api/v1/projects/:id/attachments',
    [api('routes/project-pages.test.ts')],
    async (w) => ({ url: `/projects/${w.projectId}/attachments` }),
    outcomes('200 200 404 200 200 404'),
    { invalid: async (w) => ({ url: `/projects/${w.projectId}/attachments?page=0` }) },
  ),
  route(
    'GET /api/v1/projects/:id/attachments/zip',
    [api('routes/project-files-zip.test.ts')],
    async (w) => ({ url: `/projects/${w.projectId}/attachments/zip` }),
    outcomes('200 200 404 200 200 404'),
    {
      invalid: async (w) => ({ url: `/projects/${w.projectId}/attachments/zip?ids=` }),
      binary: 'application/zip',
    },
  ),
  route(
    'POST /api/v1/projects/:id/tasks/export',
    [api('routes/project-task-export.test.ts')],
    async (w) => ({ url: `/projects/${w.projectId}/tasks/export`, payload: { filter: 'all' } }),
    outcomes('200 200 404 200 403 404'),
    { binary: 'xml' },
  ),
  route(
    'POST /api/v1/projects',
    [api('routes/org.test.ts')],
    async (w) => ({ url: '/projects', payload: { clientId: w.clientId, name: unique('Projeto') } }),
    outcomes('201 403 403 403 403 404'),
  ),
  route(
    'PATCH /api/v1/projects/:id',
    [api('routes/project-pages.test.ts'), api('routes/project-visibility.test.ts')],
    async (w) => {
      const project = await w.admin('POST', '/projects', {
        clientId: w.clientId,
        name: unique('Projeto'),
      });
      return { url: `/projects/${project.id}`, payload: { description: 'Escopo revisado' } };
    },
    outcomes('200 403 404 403 403 404'),
  ),
  route(
    'GET /api/v1/holidays/locations',
    [api('routes/holidays.test.ts')],
    async () => ({ url: '/holidays/locations?state=SP&search=Campinas' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'no query' },
  ),
  route(
    'GET /api/v1/holidays/lookup',
    [api('routes/holidays.test.ts')],
    async () => ({ url: '/holidays/lookup?year=2027' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: 'no query' },
  ),
  route(
    'POST /api/v1/holidays/import',
    [api('routes/holidays.test.ts')],
    async () => ({
      url: '/holidays/import',
      payload: { items: [{ name: unique('Feriado importado'), holidayOn: '2027-04-21' }] },
    }),
    outcomes('200 403 403 403 403 200'),
  ),
  route(
    'GET /api/v1/holidays',
    [api('routes/holidays.test.ts')],
    async () => ({ url: '/holidays' }),
    outcomes('200 200 200 200 200 200'),
    { invalid: async () => ({ url: '/holidays?userId=' }) },
  ),
  route(
    'POST /api/v1/holidays',
    [api('routes/holidays.test.ts')],
    async () => ({
      url: '/holidays',
      payload: { name: unique('Feriado'), holidayOn: '2027-05-01' },
    }),
    outcomes('201 403 403 403 403 201'),
  ),
  route(
    'PATCH /api/v1/holidays/:id',
    [api('routes/holidays.test.ts')],
    async (w) => ({ url: `/holidays/${await w.make.holiday()}`, payload: { isAnnual: true } }),
    outcomes('200 403 403 403 403 404'),
  ),
  route(
    'DELETE /api/v1/holidays/:id',
    [api('routes/holidays.test.ts')],
    async (w) => ({ url: `/holidays/${await w.make.holiday()}` }),
    outcomes('204 403 403 403 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/reports/options',
    [api('routes/api-sweep-gaps.test.ts')],
    async () => ({ url: '/reports/options' }),
    outcomes('200 403 403 403 403 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/reports/hours',
    [api('routes/reports.test.ts')],
    async () => ({ url: '/reports/hours', payload: REPORT_PERIOD }),
    outcomes('200 403 403 403 403 200'),
  ),
  route(
    'POST /api/v1/reports/timesheet',
    [api('routes/reports.test.ts')],
    async () => ({ url: '/reports/timesheet', payload: REPORT_PERIOD }),
    outcomes('200 403 403 403 403 200'),
  ),
  route(
    'POST /api/v1/reports/hours/export',
    [api('routes/reports.test.ts')],
    async () => ({
      url: '/reports/hours/export',
      payload: { ...REPORT_PERIOD, format: 'xlsx' },
    }),
    outcomes('200 403 403 403 403 200'),
    { binary: 'spreadsheetml' },
  ),
  route(
    'POST /api/v1/reports/timesheet/export',
    [api('routes/reports.test.ts')],
    async () => ({
      url: '/reports/timesheet/export',
      payload: { ...REPORT_PERIOD, format: 'xlsx' },
    }),
    outcomes('200 403 403 403 403 200'),
    { binary: 'spreadsheetml' },
  ),
  // Relatórios › Personalizados: Administrador only, 404 for everyone else (bots, which never
  // write, get 403 first). The sweep's app has no reporting role and two companies, so every run
  // is refused as unavailable (409); custom-reports.test.ts runs them on a configured app.
  route(
    'GET /api/v1/reports/custom',
    [api('routes/custom-reports.test.ts')],
    async () => ({ url: '/reports/custom' }),
    outcomes('200 404 404 404 404 200'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/reports/custom/views',
    [api('routes/custom-reports.test.ts')],
    async () => ({ url: '/reports/custom/views' }),
    outcomes('409 404 404 404 404 409'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/reports/custom',
    [api('routes/custom-reports.test.ts')],
    async () => ({
      url: '/reports/custom',
      payload: { name: unique('Relatório'), sql: 'SELECT 1' },
    }),
    outcomes('201 404 404 404 403 201'),
  ),
  route(
    'POST /api/v1/reports/custom/test',
    [api('routes/custom-reports.test.ts')],
    async () => ({ url: '/reports/custom/test', payload: { sql: 'SELECT 1' } }),
    outcomes('409 404 404 404 403 409'),
  ),
  route(
    'GET /api/v1/reports/custom/:id',
    [api('routes/custom-reports.test.ts')],
    async (w) => ({ url: `/reports/custom/${await w.make.customReport()}` }),
    outcomes('200 404 404 404 404 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'GET /api/v1/reports/custom/:id/filters',
    [api('routes/custom-reports.test.ts')],
    async (w) => ({ url: `/reports/custom/${await w.make.customReport()}/filters` }),
    outcomes('200 404 404 404 404 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'PATCH /api/v1/reports/custom/:id',
    [api('routes/custom-reports.test.ts')],
    async (w) => ({
      url: `/reports/custom/${await w.make.customReport()}`,
      payload: { description: 'Alterado' },
    }),
    outcomes('200 404 404 404 403 404'),
  ),
  route(
    'DELETE /api/v1/reports/custom/:id',
    [api('routes/custom-reports.test.ts')],
    async (w) => ({ url: `/reports/custom/${await w.make.customReport()}` }),
    outcomes('204 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/reports/custom/:id/run',
    [api('routes/custom-reports.test.ts')],
    async (w) => ({ url: `/reports/custom/${await w.make.customReport()}/run`, payload: {} }),
    outcomes('409 404 404 404 403 404'),
    { invalid: 'takes no input' },
  ),
  route(
    'POST /api/v1/reports/custom/:id/export',
    [api('routes/custom-reports.test.ts')],
    async (w) => ({
      url: `/reports/custom/${await w.make.customReport()}/export`,
      payload: { format: 'csv' },
    }),
    outcomes('409 404 404 404 403 404'),
    { binary: 'text/csv' },
  ),
];
