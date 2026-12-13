// TanStack Query keys and query options, in one place so live events invalidate the same keys
// the screens read. A task's comments, files and log sit under its own key (`['task', n, …]`), and
// everything about a board's tasks (its open tasks, each done column's pages, the column counts)
// under `['board', id, 'tasks']`; live/eventKeys.ts reloads only the parts each event changes.
import { timerRefetchInterval } from './time/runningTime.js';
import type {
  ActivityLogQuery,
  BackupOverview,
  ErrorGroupStatus,
  OverviewList,
  ProjectFileQuery,
  ProjectSummaryQuery,
  TaskTableQuery,
  ClientSummaryQuery,
  ProjectTaskQuery,
  TaskFilterParams,
  TaskLinkFilters,
  TaskListOrder,
} from '@rr/shared';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from './api.js';
import { blockingRulesByTask } from './board/blockedTasks.js';
import { withSidebarFilters } from './task-table/taskTableFilters.js';

export const keys = {
  integrations: ['integrations'] as const,
  capacity: ['sprint-capacity'] as const,
  boardCapacity: (id: string) => ['sprint-capacity', 'board', id] as const,
  userCapacity: (id: string) => ['sprint-capacity', 'user', id] as const,
  me: ['me'] as const,
  personalAutomations: ['personal-automations'] as const,
  boards: ['boards'] as const,
  /** Every column the person sees, with its board's name (the automations' column pickers). */
  allStages: ['stages'] as const,
  boardFavourites: ['me', 'board-favourites'] as const,
  board: (id: string) => ['board', id] as const,
  /** The prefix of everything about the board's tasks: its columns and its counts. */
  /** The active people who see the board: who its tasks can be assigned to. */
  boardPeople: (id: string) => ['board', id, 'people'] as const,
  boardTasks: (id: string) => ['board', id, 'tasks'] as const,
  boardBlockedTasks: (id: string) => ['board', id, 'tasks', 'blocked'] as const,
  /** Every loaded column of the board, whatever its order, filters or search. */
  boardColumns: (id: string) => ['board', id, 'tasks', 'column'] as const,
  column: (boardId: string, stageId: string, order: TaskListOrder, filters: TaskFilterParams) =>
    ['board', boardId, 'tasks', 'column', stageId, order, filters] as const,
  boardTaskCounts: (id: string, filters: TaskFilterParams) =>
    ['board', id, 'tasks', 'counts', filters] as const,
  boardChainRules: (id: string) => ['board', id, 'chain-rules'] as const,
  /** Criar em outro quadro; under the board, so every `board.*` event reloads it. */
  boardAutomations: (id: string) => ['board', id, 'automations'] as const,
  /** Regras de colunas; under the board, so every `board.*` event reloads it. */
  boardColumnRules: (id: string) => ['board', id, 'column-rules'] as const,
  /** Under the board's key, so every change to its tasks or columns redraws the charts live. */
  boardCharts: (id: string) => ['board', id, 'charts'] as const,
  projects: ['projects'] as const,
  clients: ['clients'] as const,
  tasks: ['task'] as const,
  task: (number: number) => ['task', number] as const,
  taskComments: (number: number) => ['task', number, 'comments'] as const,
  taskAttachments: (number: number) => ['task', number, 'attachments'] as const,
  taskLog: (number: number) => ['task', number, 'log'] as const,
  descriptionEdit: (number: number) => ['task', number, 'description-edit'] as const,
  /** Under the task, so its live events (task.follower_added / _removed) reload it. */
  taskFollowers: (number: number) => ['task', number, 'followers'] as const,
  /** Compartilhar's people; under the task, so its follower events reload who sees it. */
  sharePeople: (number: number) => ['task', number, 'share-people'] as const,
  taskChainHistory: (number: number) => ['task', number, 'chain-history'] as const,
  /** Planejamento; under the task, so its live events reload it. */
  taskPlanning: (number: number) => ['task', number, 'planning'] as const,
  /** Under `tasks`, so whatever reloads tasks (a rename, a delete) reloads the links' titles. */
  taskLinks: (numbers: string) => ['task', 'links', numbers] as const,
  taskLinkSearch: (search: string, filters: TaskLinkFilters) =>
    ['task', 'link-search', search, filters] as const,
  users: ['users'] as const,
  /** Under `users`, so a live change to the person reloads it with the rest. */
  myProfile: ['users', 'my-profile'] as const,
  /** A person's week and time off (Configurações › Usuários), every person under one key. */
  workSchedules: ['work-schedule'] as const,
  workScheduleOf: (userId: string) => ['work-schedule', userId] as const,
  timeOff: ['time-off'] as const,
  holidays: ['holidays'] as const,
  timeOffOf: (userId: string) => ['time-off', userId] as const,
  followablePeople: ['people', 'followable'] as const,
  teams: ['teams'] as const,
  /**
   * Equipes, whose three parts (people, capacity, counts) and the lists under its counts refresh
   * together under this prefix.
   */
  teamOverview: ['teams', 'overview'] as const,
  teamOverviewPeople: ['teams', 'overview', 'people'] as const,
  teamOverviewCapacity: ['teams', 'overview', 'capacity'] as const,
  teamOverviewTasks: ['teams', 'overview', 'tasks'] as const,
  teamOverviewList: (userId: string, list: OverviewList) =>
    ['teams', 'overview', 'list', userId, list] as const,
  /**
   * Everything of Empresa's lists (Projetos, Tarefas, Clientes) and each project's and client's
   * page. Tasks, time and files all feed their numbers, so their live events reload the whole
   * prefix (live/eventKeys.ts).
   */
  projectPages: ['project-pages'] as const,
  taskTable: (query: TaskTableQuery) => ['project-pages', 'task-table', query] as const,
  clientSummaries: (query: ClientSummaryQuery) => ['project-pages', 'clients', query] as const,
  client: (id: string) => ['project-pages', 'client', id] as const,
  projectSummaries: (query: ProjectSummaryQuery) => ['project-pages', 'list', query] as const,
  project: (id: string) => ['project-pages', id] as const,
  projectTasks: (id: string, query: ProjectTaskQuery) =>
    ['project-pages', id, 'tasks', query] as const,
  projectFiles: (id: string, query: ProjectFileQuery) =>
    ['project-pages', id, 'files', query] as const,
  taskTypes: ['task-types'] as const,
  tags: ['tags'] as const,
  /** Justificar o dia's reasons; the prefix of the list with the archived ones too. */
  justificationReasons: ['justification-reasons'] as const,
  allJustificationReasons: ['justification-reasons', 'with-archived'] as const,
  permissionProfiles: ['permission-profiles'] as const,
  emailSettings: ['email-settings'] as const,
  backups: ['backups'] as const,
  currentImport: ['imports', 'current'] as const,
  runrunitImportState: ['imports', 'runrunit'] as const,
  /** Configurações › Log de atividades: every page and filter under it. */
  activityLog: ['activity-log'] as const,
  errorGroups: ['error-groups'] as const,
  errorGroupList: (sort: string, status: string | null) =>
    ['error-groups', 'list', sort, status] as const,
  errorGroup: (id: string) => ['error-groups', id] as const,
  notifications: ['notifications'] as const,
  recentTasks: ['recent-tasks'] as const,
  /** Under the task; time events, and changes to who may track time on it, reload it. */
  taskTime: (number: number) => ['task', number, 'time'] as const,
  taskDailyTime: (number: number) => ['task', number, 'daily', 'time'] as const,
  /** Under the board; time events, and tasks placed on or taken off the board, reload it. */
  boardTime: (id: string) => ['board', id, 'time'] as const,
  /** Every answer of Eu's tasks' time. */
  allTasksTime: ['tasks-time'] as const,
  /**
   * Eu's tasks' time, by their numbers in order (`'12,34'`): time events of one of them reload it
   * (live/eventKeys.ts).
   */
  tasksTime: (numbers: readonly number[]) =>
    ['tasks-time', [...numbers].sort((a, b) => a - b).join(',')] as const,
  /** Not under `me`: that key is never refetched (see meQuery). */
  myTimer: ['my-timer'] as const,
  timeEntries: ['time-entries'] as const,
  timeEntriesOf: (from: string, to: string) => ['time-entries', from, to] as const,
};

/**
 * Who is signed in, with their preferences. Loaded before any signed-in screen (router
 * `beforeLoad`) and then kept by the app itself: preferences change in this cache first and are
 * saved a moment later (preferences.ts). It is never stale, so a screen or the tab strip mounting
 * does not refetch it: a refetch would bring back the server's preferences over a change still
 * waiting to be saved (the board tab vanished, or looped, when a screen opened right after the
 * board changed). Login removes it and logout clears the cache, so each sign-in fetches it anew.
 */
export const meQuery = queryOptions({
  queryKey: keys.me,
  queryFn: api.me,
  retry: false,
  staleTime: Infinity,
});
export const myProfileQuery = queryOptions({ queryKey: keys.myProfile, queryFn: api.myProfile });
export const holidaysQuery = (userId?: string) =>
  queryOptions({
    queryKey: [...keys.holidays, userId ?? 'company'],
    queryFn: () => api.holidays(userId),
  });
export const boardsQuery = queryOptions({ queryKey: keys.boards, queryFn: api.boards });
export const boardCapacityQuery = (id: string) =>
  queryOptions({ queryKey: keys.boardCapacity(id), queryFn: () => api.boardCapacity(id) });
export const userCapacityQuery = (id: string) =>
  queryOptions({ queryKey: keys.userCapacity(id), queryFn: () => api.userCapacity(id) });
export const teamTaskTypesQuery = (id: string) =>
  queryOptions({ queryKey: ['team-task-types', id], queryFn: () => api.teamTaskTypes(id) });
export const boardBlockedTasksQuery = (id: string) =>
  queryOptions({
    queryKey: keys.boardBlockedTasks(id),
    queryFn: async () => blockingRulesByTask(await api.boardBlockedTasks(id)),
  });
export const boardFavouritesQuery = queryOptions({
  queryKey: keys.boardFavourites,
  queryFn: api.boardFavourites,
});
export const boardQuery = (id: string) =>
  queryOptions({ queryKey: keys.board(id), queryFn: () => api.board(id) });
/** The ids of the active people who see the board (`GET /boards/:id/people`). */
export const boardPeopleQuery = (id: string) =>
  queryOptions({ queryKey: keys.boardPeople(id), queryFn: () => api.boardPeople(id) });
/** Column counts; the last ones stay on screen while new filters are counted. */
export const boardTaskCountsQuery = (id: string, filters: TaskFilterParams) =>
  queryOptions({
    queryKey: keys.boardTaskCounts(id, filters),
    queryFn: async () => {
      const { stages } = await api.boardTaskCounts(id, filters);
      return new Map(stages.map((row) => [row.stageId, row.count] as const));
    },
    placeholderData: keepPreviousData,
  });
export const boardChainRulesQuery = (id: string) =>
  queryOptions({ queryKey: keys.boardChainRules(id), queryFn: () => api.chainRules(id) });
export const boardAutomationsQuery = (id: string) =>
  queryOptions({ queryKey: keys.boardAutomations(id), queryFn: () => api.boardAutomations(id) });
export const taskPlanningQuery = (number: number) =>
  queryOptions({ queryKey: keys.taskPlanning(number), queryFn: () => api.taskPlanning(number) });
export const boardColumnRulesQuery = (id: string) =>
  queryOptions({ queryKey: keys.boardColumnRules(id), queryFn: () => api.columnRules(id) });
export const projectsQuery = queryOptions({
  queryKey: keys.projects,
  queryFn: api.projects,
});
export const allStagesQuery = queryOptions({
  queryKey: keys.allStages,
  queryFn: api.filterStages,
});
export const teamsQuery = queryOptions({ queryKey: keys.teams, queryFn: api.teams });
// Under `keys.teams`, so a change in Configurações › Equipes refreshes the overview too.
// Empresa › Projetos. A new page, filter or search keeps the rows on screen until it arrives.
export const projectSummariesQuery = (query: ProjectSummaryQuery) =>
  queryOptions({
    queryKey: keys.projectSummaries(query),
    queryFn: () => api.projectSummaries(query),
    placeholderData: keepPreviousData,
  });
export const taskTableQuery = (query: TaskTableQuery & { fields?: string }) =>
  queryOptions({
    queryKey: keys.taskTable(query),
    queryFn: () => api.taskTable(withSidebarFilters(query)),
    placeholderData: keepPreviousData,
  });
export const clientSummariesQuery = (query: ClientSummaryQuery) =>
  queryOptions({
    queryKey: keys.clientSummaries(query),
    queryFn: () => api.clientSummaries(query),
    placeholderData: keepPreviousData,
  });
export const clientQuery = (id: string) =>
  queryOptions({ queryKey: keys.client(id), queryFn: () => api.client(id) });
export const projectQuery = (id: string) =>
  queryOptions({ queryKey: keys.project(id), queryFn: () => api.project(id) });
export const projectTasksQuery = (id: string, query: ProjectTaskQuery & { fields?: string }) =>
  queryOptions({
    queryKey: keys.projectTasks(id, query),
    queryFn: () => api.projectTasks(id, withSidebarFilters(query)),
    placeholderData: keepPreviousData,
  });
export const projectFilesQuery = (id: string, query: ProjectFileQuery) =>
  queryOptions({
    queryKey: keys.projectFiles(id, query),
    queryFn: () => api.projectFiles(id, query),
    placeholderData: keepPreviousData,
  });

export const teamOverviewPeopleQuery = queryOptions({
  queryKey: keys.teamOverviewPeople,
  queryFn: api.teamOverviewPeople,
});

export const teamOverviewCapacityQuery = queryOptions({
  queryKey: keys.teamOverviewCapacity,
  queryFn: api.teamOverviewCapacity,
});

export const teamOverviewTasksQuery = queryOptions({
  queryKey: keys.teamOverviewTasks,
  queryFn: api.teamOverviewTasks,
});

/** The tasks under one of a person's counts on Equipes (Abertas, Entregues). */
export const teamOverviewListQuery = (userId: string, list: OverviewList) =>
  queryOptions({
    queryKey: keys.teamOverviewList(userId, list),
    queryFn: () => api.teamOverviewList(userId, list),
  });

// A 404 for whoever neither manages nor binds profiles: no point asking again.
export const permissionProfilesQuery = queryOptions({
  queryKey: keys.permissionProfiles,
  queryFn: api.permissionProfiles,
  retry: false,
});

/** Configurações › Erros: the grouped errors, newest or most frequent first. */
export const emailSettingsQuery = queryOptions({
  queryKey: keys.emailSettings,
  queryFn: () => api.emailSettings(),
});

/**
 * How often Configurações › Backup asks again: every 3 s while the newest backup waits or runs, so
 * its status and the button follow it by themselves; not at all otherwise.
 */
export function backupOverviewRefetchMs(overview: BackupOverview | undefined): number | false {
  const status = overview?.lastRun?.status;
  return status === 'queued' || status === 'running' ? 3000 : false;
}

/** Configurações › Backup in one answer: settings, destinations, backups and the server's space. */
export const backupOverviewQuery = queryOptions({
  queryKey: keys.backups,
  queryFn: () => api.backupOverview(),
  refetchInterval: (query) => backupOverviewRefetchMs(query.state.data),
});

/** Configurações › Importar: the run going now, asked again every second while it goes. */
export const currentImportQuery = queryOptions({
  queryKey: keys.currentImport,
  queryFn: () => api.currentImport(),
  refetchInterval: (query) => {
    const status = query.state.data?.run?.status;
    return status === 'running' || status === 'stopping' ? 1000 : false;
  },
});

export const runrunitImportStateQuery = queryOptions({
  queryKey: keys.runrunitImportState,
  queryFn: () => api.runrunitImportState(),
});

export const errorGroupsQuery = (sort: 'recent' | 'frequent', status: ErrorGroupStatus | null) =>
  queryOptions({
    queryKey: keys.errorGroupList(sort, status),
    queryFn: () => api.errorGroups(sort, status),
    retry: false,
  });

/**
 * One page of Configurações › Log de atividades. The page shown stays while the next one comes,
 * so the table does not jump to placeholders at each Próxima.
 */
export const activityLogQuery = (query: ActivityLogQuery) =>
  queryOptions({
    queryKey: [...keys.activityLog, query] as const,
    queryFn: () => api.activityLog(query),
    placeholderData: keepPreviousData,
    retry: false,
  });

/** One group with its occurrences and stacks. */
export const errorGroupQuery = (id: string) =>
  queryOptions({ queryKey: keys.errorGroup(id), queryFn: () => api.errorGroup(id), retry: false });

// The task screen's heading is the client of the task's project. A guest sees no clients (404):
// no heading, and no point asking again.
export const clientsQuery = queryOptions({
  queryKey: keys.clients,
  queryFn: api.clients,
  retry: false,
});
export const taskQuery = (number: number) =>
  queryOptions({ queryKey: keys.task(number), queryFn: () => api.task(number) });
export const taskCommentsQuery = (number: number) =>
  queryOptions({ queryKey: keys.taskComments(number), queryFn: () => api.comments(number) });
export const taskAttachmentsQuery = (number: number) =>
  queryOptions({ queryKey: keys.taskAttachments(number), queryFn: () => api.attachments(number) });
export const taskLogQuery = (number: number) =>
  queryOptions({ queryKey: keys.taskLog(number), queryFn: () => api.taskLog(number) });
export const taskChainHistoryQuery = (number: number) =>
  queryOptions({
    queryKey: keys.taskChainHistory(number),
    queryFn: () => api.taskChainHistory(number),
  });
// People and task types change rarely; the task screen reads them for names and pickers.
export const taskFollowersQuery = (number: number) =>
  queryOptions({ queryKey: keys.taskFollowers(number), queryFn: () => api.taskFollowers(number) });

export const sharePeopleQuery = (number: number) =>
  queryOptions({ queryKey: keys.sharePeople(number), queryFn: () => api.sharePeople(number) });

export const followablePeopleQuery = queryOptions({
  queryKey: keys.followablePeople,
  queryFn: api.followablePeople,
});

export const workScheduleQuery = (userId: string) =>
  queryOptions({ queryKey: keys.workScheduleOf(userId), queryFn: () => api.workSchedule(userId) });

export const timeOffQuery = (userId: string) =>
  queryOptions({ queryKey: keys.timeOffOf(userId), queryFn: () => api.timeOff(userId) });

export const usersQuery = queryOptions({
  queryKey: keys.users,
  queryFn: api.users,
});
export const userQuery = (id: string) =>
  queryOptions({
    queryKey: [...keys.users, 'detail', id],
    queryFn: () => api.user(id),
    retry: false,
  });
export const taskTypesQuery = queryOptions({
  queryKey: keys.taskTypes,
  queryFn: async () => (await api.taskTypes()).items,
});
// The Configurações panel's tags (clients and teams are above), and the board's Tags filter. An
// actor who sees no tags gets a 404: no tags to filter by, and no point asking again.
export const tagsQuery = queryOptions({
  queryKey: keys.tags,
  queryFn: api.tags,
  retry: false,
});
// Motivos de justificativa: the active ones, which everyone picks from in Justificar o dia, and the
// list with the archived ones too, which only whoever keeps it may read.
export const justificationReasonsQuery = queryOptions({
  queryKey: keys.justificationReasons,
  queryFn: api.justificationReasons,
});
export const allJustificationReasonsQuery = queryOptions({
  queryKey: keys.allJustificationReasons,
  queryFn: api.allJustificationReasons,
});
// The bell. New ones arrive on the live socket (live/socket.ts), which invalidates this key.
export const notificationsQuery = queryOptions({
  queryKey: keys.notifications,
  queryFn: api.notifications,
});
// Time (spec §15). Active timers tick from counted snapshots and refresh at working-window boundaries.
export const taskTimeQuery = (number: number) =>
  queryOptions({
    queryKey: keys.taskTime(number),
    queryFn: () => api.taskTime(number),
    refetchInterval: (query) =>
      timerRefetchInterval(
        query.state.data?.people
          .filter((person) => person.runningSince !== null)
          .map((person) => person.runningTime) ?? [],
      ),
  });
export const taskDailyTimeQuery = (number: number) =>
  queryOptions({
    queryKey: keys.taskDailyTime(number),
    queryFn: () => api.taskDailyTime(number),
    // The running day ticks on screen (task/dailyTimeRunning.ts); ask again at its boundary.
    refetchInterval: (query) =>
      timerRefetchInterval(query.state.data?.running.map((timer) => timer.runningTime) ?? []),
  });
export const boardChartsQuery = (boardId: string) =>
  queryOptions({ queryKey: keys.boardCharts(boardId), queryFn: () => api.boardCharts(boardId) });
export const boardTimeQuery = (boardId: string) =>
  queryOptions({
    queryKey: keys.boardTime(boardId),
    queryFn: () => api.boardTime(boardId),
    refetchInterval: (query) =>
      timerRefetchInterval(
        query.state.data?.items.flatMap((item) => item.running.map((timer) => timer.runningTime)) ??
          [],
      ),
  });
/** `numbers` in order, so the same tasks listed in another order share one answer. */
export const tasksTimeQuery = (numbers: readonly number[]) => {
  const inOrder = [...numbers].sort((a, b) => a - b);
  return queryOptions({
    queryKey: keys.tasksTime(inOrder),
    queryFn: () => api.tasksTime(inOrder),
    enabled: inOrder.length > 0,
    refetchInterval: (query) =>
      timerRefetchInterval(
        query.state.data?.items.flatMap((item) => item.running.map((timer) => timer.runningTime)) ??
          [],
      ),
  });
};
export const myTimerQuery = queryOptions({
  queryKey: keys.myTimer,
  queryFn: api.myTimer,
  refetchInterval: (query) =>
    timerRefetchInterval(query.state.data?.running ? [query.state.data.running.runningTime] : []),
});
export const timeEntriesQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: keys.timeEntriesOf(from, to),
    queryFn: async () => (await api.timeEntries(from, to)).items,
    refetchInterval: (query) =>
      timerRefetchInterval(
        query.state.data
          ?.filter((entry) => entry.source === 'timer' && entry.endedAt === null)
          .map((entry) => entry.runningTime) ?? [],
      ),
  });
