// Code-based TanStack Router routes:
//   /login              Login
//   /trocar-senha       The password change after an administrator's reset (password-change.tsx)
//   /primeiro-acesso    install.sh's admin setup account: Usuários alone (setup/SetupAccountScreen.tsx)
//   /                   → the person's last board (preferences.boardId), else /boards
//   /boards             Quadros (boards the user can see)
//   /boards/$boardId    Quadro (one live board); ?task=<number> opens that task's window over it
//   /tasks/$number      Tarefa (one task, in its own tab of the tab strip)
//   /eu                 Eu (the person's own tasks and time)
//   /pessoas/$personId   A teammate's tasks, restricted to the viewer's access
//   /equipes            Equipes (the teams the user can see)
//   /projetos           Empresa › Projetos: Todos os projetos (?filter, search, sort, direction, page)
//   /projetos/$projectId One project's page; ?tab=description|tasks|files (Estatísticas without)
//   /tarefas            Empresa › Tarefas: every task (?filter, subtasks, search, sort, direction, page)
//   /clientes           Empresa › Clientes: Todos os clientes (?filter, search, sort, direction, page)
//   /clientes/$clientId A client's projects (the same view as /projetos)
//   /empresa/api        Empresa › Wiki da API: integration guide and generated endpoint reference
// Everything but /login, /trocar-senha and /primeiro-acesso sits under a layout route that loads
// `/auth/me`, sends a 401 to /login, a person who must replace a temporary password to
// /trocar-senha, and the setup account to /primeiro-acesso.
// Any other address shows the not-found screen inside that layout (routes/not-found.tsx).
// Settings have no route: a board's Configurações is a modal over any of these screens
// (BoardSettingsDialog).
import { AssistantProvider } from './assistant/AssistantProvider.js';
import { MiniWindowsProvider } from './task-windows/MiniWindowsProvider.js';
import type { QueryClient } from '@tanstack/react-query';
import { Suspense, type ReactNode } from 'react';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  notFound,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { ApiError } from './api.js';
import { BoardSettingsProvider } from './board-settings/BoardSettingsDialog.js';
import { ShortcutHelpProvider } from './shortcuts/ShortcutHelp.js';
import { FollowupPromptProvider } from './components/FollowupPrompt.js';
import { ColumnRulePromptProvider } from './components/ColumnRulePrompt.js';
import { ReopenPromptProvider } from './components/ReopenPrompt.js';
import { NoticeProvider } from './components/Notice.js';
import { ClosesOnOutsideClickProvider } from './components/closesOnOutsideClick.js';
import { lazyPart } from './components/lazyPart.js';
import { ScreenPlaceholder } from './components/LoadingPlaceholder.js';
import { ErrorScreen } from './errors/ErrorScreen.js';
import { euSearchFrom } from './eu/euView.js';
import { euEntrySearch } from './eu/euViewMemory.js';
import { LiveConnectionProvider } from './live/LiveConnection.js';
import { meQuery } from './queries.js';
import { listViewFrom, listViewSearch } from './projects/listSearch.js';
import { projectPageSearch } from './projects/projectTabs.js';
import { clientViewFrom, clientViewSearch } from './clients/clientListView.js';
import { tasksViewFrom, tasksViewSearch } from './task-table/taskTableView.js';
import { CompanySettingsProvider } from './settings/CompanySettingsDialog.js';
import { taskWindowSearch } from './task/taskAddress.js';
import { TaskNavigationGuard } from './task/TaskNavigationGuard.js';
import { NO_SCREEN_TAB } from './screen-tabs/screenTabAddresses.js';

// Each screen is a file of its own, fetched the first time it is opened (components/lazyPart.ts),
// so a first visit downloads the app's frame and the screen it lands on, not every screen. What
// a route needs before its screen comes (its address's search, its redirects) stays above.
const LoginScreen = lazyPart(() => import('./routes/login.js'), 'LoginScreen');
const PasswordChangeScreen = lazyPart(
  () => import('./routes/password-change.js'),
  'PasswordChangeScreen',
);
const SetupAccountScreen = lazyPart(
  () => import('./setup/SetupAccountScreen.js'),
  'SetupAccountScreen',
);
const UnknownAddressScreen = lazyPart(
  () => import('./routes/not-found.js'),
  'UnknownAddressScreen',
);
const BoardsScreen = lazyPart(() => import('./routes/boards.js'), 'BoardsScreen');
const BoardScreen = lazyPart(() => import('./routes/board.js'), 'BoardScreen');
const TaskPage = lazyPart(() => import('./routes/task.js'), 'TaskPage');
const EuScreen = lazyPart(() => import('./eu/EuScreen.js'), 'EuScreen');
const PersonPage = lazyPart(() => import('./eu/PersonPage.js'), 'PersonPage');
const TeamsScreen = lazyPart(() => import('./routes/teams.js'), 'TeamsScreen');
const ProjectsScreen = lazyPart(() => import('./projects/ProjectsScreen.js'), 'ProjectsScreen');
const ProjectPage = lazyPart(() => import('./projects/ProjectPage.js'), 'ProjectPage');
const TasksScreen = lazyPart(() => import('./task-table/TasksScreen.js'), 'TasksScreen');
const ClientsScreen = lazyPart(() => import('./clients/ClientsScreen.js'), 'ClientsScreen');
const ClientPage = lazyPart(() => import('./clients/ClientPage.js'), 'ClientPage');
const ApiWikiScreen = lazyPart(() => import('./api-wiki/ApiWikiScreen.js'), 'ApiWikiScreen');
// Every Relatórios address comes from one file: whoever opens one report usually opens another.
const reportScreen = (name: keyof typeof import('./reports/reportRouteScreens.js')) =>
  lazyPart(() => import('./reports/reportRouteScreens.js'), name);

export type RouterContext = { queryClient: QueryClient };

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginScreen,
});

/** `/auth/me`, or a redirect to /login when nobody is signed in. */
async function signedInPerson(queryClient: QueryClient) {
  try {
    return await queryClient.ensureQueryData(meQuery);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      throw redirect({ to: '/login' });
    }
    throw error;
  }
}

// Outside the signed-in layout: its providers (the live connection among them) would ask the
// server for what it refuses until the password is changed.
const passwordChangeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/trocar-senha',
  beforeLoad: async ({ context }) => {
    const me = await signedInPerson(context.queryClient);
    if (!me.mustChangePassword) throw redirect({ to: '/' });
  },
  component: PasswordChangeScreen,
});

// What every signed-in screen sits in. The delivery prompt and the Reabrir dialog can follow a
// move on any of them, and a board's Configurações and the company's can open over any of them.
// The company's is the outer one so the board's Automações can open it too (its short-names
// pointer). A short notice ("Tarefa #12 criada") can follow a save on any of them. The live
// connection keeps every screen current (live/LiveConnection.tsx). The history assistant's
// conversation lives here too, so it stays while the person changes screens, and so do the mini
// task windows (task-windows/MiniWindowsProvider.tsx) and the guard every navigation to a task
// passes (task/TaskNavigationGuard.tsx). Around them all, the person's "Fechar janelas ao clicar
// fora" reaches every modal.
function SignedInProviders({ children }: { children: ReactNode }) {
  return (
    <ClosesOnOutsideClickProvider>
      <ShortcutHelpProvider>
        <LiveConnectionProvider>
          <NoticeProvider>
            <FollowupPromptProvider>
              <ReopenPromptProvider>
                <ColumnRulePromptProvider>
                  <CompanySettingsProvider>
                    <BoardSettingsProvider>
                      <AssistantProvider>
                        <MiniWindowsProvider>
                          <TaskNavigationGuard />
                          {children}
                        </MiniWindowsProvider>
                      </AssistantProvider>
                    </BoardSettingsProvider>
                  </CompanySettingsProvider>
                </ColumnRulePromptProvider>
              </ReopenPromptProvider>
            </FollowupPromptProvider>
          </NoticeProvider>
        </LiveConnectionProvider>
      </ShortcutHelpProvider>
    </ClosesOnOutsideClickProvider>
  );
}

// install.sh's `admin` / `admin` setup account sees Usuários and nothing else (owner,
// 2026-12-07): its own page, outside the signed-in layout, whose live connection and screens
// the API refuses it. Everybody else is sent on to the app.
const setupAccountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/primeiro-acesso',
  beforeLoad: async ({ context }) => {
    const me = await signedInPerson(context.queryClient);
    if (me.mustChangePassword) throw redirect({ to: '/trocar-senha' });
    if (!me.isSetupAccount) throw redirect({ to: '/' });
  },
  component: SetupAccountScreen,
});

const authedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'authed',
  beforeLoad: async ({ context }) => {
    const me = await signedInPerson(context.queryClient);
    if (me.mustChangePassword) throw redirect({ to: '/trocar-senha' });
    if (me.isSetupAccount) throw redirect({ to: '/primeiro-acesso' });
    return { me };
  },
  component: () => (
    <SignedInProviders>
      <Outlet />
    </SignedInProviders>
  ),
  // An unknown address is drawn here, inside the signed-in layout, rather than by the root (whose
  // default is a bare English "Not Found"): the person is signed in first, and gets the top bar.
  // The router draws it instead of the layout's component, so it brings the same providers: the
  // top bar needs them (the history assistant in its mark, the live connection, the notices).
  // Its screen loads on first use like the others; the router does not wait for it as it does for
  // a route's component, so its placeholder is drawn here.
  notFoundComponent: () => (
    <SignedInProviders>
      <Suspense fallback={<ScreenPlaceholder />}>
        <UnknownAddressScreen />
      </Suspense>
    </SignedInProviders>
  ),
});

const indexRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/',
  beforeLoad: ({ context }) => {
    const boardId = context.me.preferences.boardId;
    if (boardId) throw redirect({ to: '/boards/$boardId', params: { boardId } });
    // The landing is the app's move, not the person's: it opens no Quadros tab.
    throw redirect({ to: '/boards', state: NO_SCREEN_TAB });
  },
});

const boardsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/boards',
  component: BoardsScreen,
});

export const boardRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/boards/$boardId',
  validateSearch: taskWindowSearch,
  component: BoardScreen,
});

export const taskRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/tasks/$number',
  component: TaskPage,
});

export const euRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/eu',
  validateSearch: euSearchFrom,
  // Coming to Eu from elsewhere at a bare `/eu` (the top bar's Eu link, a board) brings back the
  // person's last view (eu/euViewMemory.ts). Only on the way in: inside Eu, a change of sub-tab or
  // Limpar filtros that reaches the defaults stays there.
  beforeLoad: ({ context, search, cause }) => {
    if (cause !== 'enter') return;
    const remembered = euEntrySearch(context.me.id, search);
    if (remembered !== null) throw redirect({ to: '/eu', search: remembered, replace: true });
  },
  component: EuScreen,
});

const teamsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/equipes',
  validateSearch: taskWindowSearch,
  component: TeamsScreen,
});

const personRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/pessoas/$personId',
  validateSearch: euSearchFrom,
  beforeLoad: ({ context, params }) => {
    if (params.personId === context.me.id) throw redirect({ to: '/eu' });
  },
  component: PersonPage,
});

const reportsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/relatorios',
  component: reportScreen('ReportsListScreen'),
});
const apiWikiRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/empresa/api',
  component: ApiWikiScreen,
});
const timesheetRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/relatorios/planilhas',
  component: reportScreen('TimesheetReportScreen'),
});
const projectHoursRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/relatorios/horas-por-projeto',
  component: reportScreen('ProjectHoursReportScreen'),
});
const newCustomReportRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/relatorios/personalizados/novo',
  component: reportScreen('NewCustomReportScreen'),
});
const customReportRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/relatorios/personalizados/$reportId',
  component: reportScreen('CustomReportScreen'),
});
const editCustomReportRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/relatorios/personalizados/$reportId/editar',
  component: reportScreen('EditCustomReportScreen'),
});

const projectsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/projetos',
  validateSearch: (search: Record<string, unknown>) => listViewSearch(listViewFrom(search)),
  component: ProjectsScreen,
});

const projectRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/projetos/$projectId',
  validateSearch: (search: Record<string, unknown>) => ({
    ...projectPageSearch(search),
    ...taskWindowSearch(search),
  }),
  component: ProjectPage,
});

const tasksRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/tarefas',
  validateSearch: (search: Record<string, unknown>) => ({
    ...tasksViewSearch(tasksViewFrom(search)),
    ...taskWindowSearch(search),
  }),
  component: TasksScreen,
});

const clientsRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/clientes',
  validateSearch: (search: Record<string, unknown>) => clientViewSearch(clientViewFrom(search)),
  component: ClientsScreen,
});

const clientRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '/clientes/$clientId',
  validateSearch: (search: Record<string, unknown>) => listViewSearch(listViewFrom(search)),
  component: ClientPage,
});

// Any address no route above takes. Without it an unknown top-level address (/teams) matched only
// the root, which drew a bare "Not Found" with no sign-in check; this keeps it under the signed-in
// layout, which draws its notFoundComponent.
const unknownAddressRoute = createRoute({
  getParentRoute: () => authedRoute,
  path: '$',
  beforeLoad: () => {
    throw notFound();
  },
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  setupAccountRoute,
  passwordChangeRoute,
  authedRoute.addChildren([
    indexRoute,
    boardsRoute,
    boardRoute,
    taskRoute,
    euRoute,
    teamsRoute,
    personRoute,
    reportsRoute,
    apiWikiRoute,
    timesheetRoute,
    projectHoursRoute,
    newCustomReportRoute,
    customReportRoute,
    editCustomReportRoute,
    projectsRoute,
    projectRoute,
    tasksRoute,
    clientsRoute,
    clientRoute,
    unknownAddressRoute,
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: false,
    // A screen that fails to draw shows a friendly message (and is reported), never a blank page.
    defaultErrorComponent: ErrorScreen,
    // While a screen's file is on its way (components/lazyPart.ts): drawn only if that takes
    // longer than the router's pendingMs (a second), so a quick load shows no flash.
    defaultPendingComponent: ScreenPlaceholder,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
