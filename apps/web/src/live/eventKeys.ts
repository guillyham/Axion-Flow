// Which queries each live event makes stale: the one place that ties server events to what the
// screens show, so a change reaches every open screen, whoever made it. The web app hears every
// event of the company it may see on one socket (the `company` topic, apps/api/src/realtime/
// company-topic.ts) and reloads what this returns (liveRefresher.ts). A new screen whose query
// sits under one of these keys is kept live with nothing more to do; one with a new key adds it
// here, and a new part of the task screen (`['task', n, part]`) adds its part to `taskPartOf`.
// The audit behind it, screen by screen, is docs/live-updates.md.
//
// Each event names only what it can change: TanStack Query refetches every named query on screen,
// so a key named for nothing costs a request in every open browser (the 2026-12-03 scale
// simulation found the server's cores saturate first). The rest are marked stale and reload when
// they next appear.
import { reachOf, type PermissionHolder, type PermissionKey } from '@rr/shared';
import type { QueryFilters, QueryKey } from '@tanstack/react-query';
import { euKeys } from '../eu/queries.js';
import { keys } from '../queries.js';
import { customReportQueriesOf } from '../reports/custom/queries.js';
import type { LiveEvent } from './socket.js';

/** Every Buscar em tudo answer (components/SearchEverything.tsx). */
export const searchKey = ['search'] as const;

const byKey = (queryKey: QueryKey): QueryFilters => ({ queryKey });

/** Queries under `['board', <any id>, part]`: a part of every board, such as its people. */
function partOfEveryBoard(part: string): QueryFilters {
  return { predicate: (query) => query.queryKey[0] === 'board' && query.queryKey[2] === part };
}

/**
 * The parts of a task's screen that live events change, each under `['task', n, …]` (queries.ts).
 * `summary` is `['task', n]` itself. Who is editing the description is not one: a lease is not an
 * event (useDescriptionEdit.ts asks for it itself).
 */
type TaskPart =
  'summary' | 'log' | 'comments' | 'attachments' | 'followers' | 'chain' | 'time' | 'planning';

const ALL_TASK_PARTS: readonly TaskPart[] = [
  'summary',
  'log',
  'comments',
  'attachments',
  'followers',
  'chain',
  'time',
  'planning',
];

/** The part of a task's screen `queryKey` is, or null when it is no part events change. */
function taskPartOf(queryKey: QueryKey): TaskPart | null {
  if (queryKey[0] !== 'task' || typeof queryKey[1] !== 'number') return null;
  if (queryKey.length === 2) return 'summary';
  switch (queryKey[2]) {
    case 'log':
    case 'comments':
    case 'attachments':
    case 'followers':
    case 'time':
    case 'planning':
      return queryKey[2];
    case 'chain-history':
      return 'chain';
    // `['task', n, 'daily', 'time']`: the time panel's days.
    case 'daily':
      return 'time';
    default:
      return null;
  }
}

/** `parts` of one task's screen, or of every task's when `taskNumber` is undefined. */
function partsOfTask(taskNumber: number | undefined, parts: readonly TaskPart[]): QueryFilters {
  return {
    predicate: (query) => {
      const part = taskPartOf(query.queryKey);
      if (part === null || !parts.includes(part)) return false;
      return taskNumber === undefined || query.queryKey[1] === taskNumber;
    },
  };
}

/** `parts` of the event's task screen (of every task's, if the event names no task). */
function taskScreen(event: LiveEvent, parts: readonly TaskPart[]): QueryFilters {
  return partsOfTask(event.subject?.taskNumber, parts);
}

/** The event's boards: the task's, and for a move to another board the one it left too. */
function boardIdsOf(event: LiveEvent): string[] {
  return event.subject?.boardIds ?? [];
}

function boardsOf(event: LiveEvent, keyOf: (boardId: string) => QueryKey): QueryFilters[] {
  return boardIdsOf(event).map((boardId) => byKey(keyOf(boardId)));
}

/** The board itself (`GET /boards/:id`), without its tasks, people, rules or time under it. */
const boardItself = (boardId: string): QueryFilters => ({
  queryKey: keys.board(boardId),
  exact: true,
});

/** Events that change other tasks too (their chain panel, links to the task, Criada a partir de). */
const TASKS_LINKED_EVENTS = new Set([
  'task.chain_set',
  'task.chain_linked',
  'task.chain_enabled_set',
  'task.chain_round_started',
  'task.cloned',
  'task.link_cut',
  'task.deleted',
  'followup.created',
]);

/**
 * Events that put a task in a column or take it out: the board's own answer says which columns
 * still hold tasks (`hasTasks`), and its time lists the tasks on it.
 */
const PLACEMENT_EVENTS = new Set([
  'task.created',
  'task.moved',
  'task.reopened',
  'task.deleted',
  'task.cloned',
  'followup.created',
]);

/**
 * Events that change who may work on the task, or whether it is closed: what the reader may do in
 * every part of its screen (comment, attach, track time) may change with them.
 */
const RIGHTS_EVENTS = new Set([
  'task.assigned',
  'task.unassigned',
  'task.moved',
  'task.reopened',
  'task.follower_added',
  'task.follower_removed',
  'task.follower_edit_granted',
  'task.follower_edit_revoked',
]);

/** Events about who follows the task: they change no card, count, capacity or project figure. */
const FOLLOWER_EVENTS = new Set([
  'task.follower_added',
  'task.follower_removed',
  'task.follower_edit_granted',
  'task.follower_edit_revoked',
]);

/** A task placed or taken away: which columns hold tasks, and the board's time list. */
function placementOnBoards(event: LiveEvent): QueryFilters[] {
  return [...boardIdsOf(event).map(boardItself), ...boardsOf(event, keys.boardTime)];
}

/**
 * Hours, destination, project, title and person agreed for the tasks a board rule will create from this
 * one.
 */
const PLANNING_EVENTS = new Set([
  'task.planned_estimate_set',
  'task.planned_target_set',
  'task.planned_project_set',
  'task.planned_title_set',
  'task.planned_assignee_set',
  'task.planned_steps_set',
]);

/** Planejamento's hours count as previstas in Capacidade; nothing else shows them. */
function planningChanged(event: LiveEvent): QueryFilters[] {
  return [taskScreen(event, ['planning', 'log']), byKey(keys.capacity), byKey(keys.teamOverview)];
}

/**
 * A board rule (Criar em outro quadro) created, changed or removed: its cards, and every open
 * Planejamento, whose rows are the tasks the board's rules will create. Capacity is added with the
 * other `board.*` events (queriesToRefresh).
 */
function boardRuleChanged(event: LiveEvent): QueryFilters[] {
  return [byKey(keys.boardAutomations(event.entityId)), partsOfTask(undefined, ['planning'])];
}

/** A task created, changed, moved, (un)assigned, (un)followed, tagged, chained or deleted. */
function taskChanged(event: LiveEvent): QueryFilters[] {
  // Planejamento's rows follow the task's type and board, and the rule that applies to them.
  const ownParts: readonly TaskPart[] = RIGHTS_EVENTS.has(event.type)
    ? ALL_TASK_PARTS
    : ['summary', 'log', 'chain', 'planning'];
  const screens = [taskScreen(event, ownParts)];
  // Other tasks show it in their chain panel and in Criada a partir de.
  if (TASKS_LINKED_EVENTS.has(event.type))
    screens.push(partsOfTask(undefined, ['summary', 'chain']));
  const listsThatShowIt = [
    // The titles of links to it, and the link picker's answers.
    byKey(['task', 'links']),
    byKey(['task', 'link-search']),
    byKey(euKeys.tasks),
    byKey(searchKey),
    byKey(['task-filter-options']),
  ];
  if (FOLLOWER_EVENTS.has(event.type)) return [...screens, ...listsThatShowIt];
  return [
    ...screens,
    ...listsThatShowIt,
    // Its cards and the column counts; the charts count the cards.
    ...boardsOf(event, keys.boardTasks),
    ...boardsOf(event, keys.boardCharts),
    ...(PLACEMENT_EVENTS.has(event.type) ? placementOnBoards(event) : []),
    byKey(keys.teamOverview),
    byKey(keys.projectPages),
    byKey(keys.capacity),
  ];
}

/** Eu's task times (`keys.tasksTime`) that list the event's task (all of them if it names none). */
function taskTimesListing(event: LiveEvent): QueryFilters {
  const taskNumber = event.subject?.taskNumber;
  return {
    predicate: (query) => {
      if (query.queryKey[0] !== keys.allTasksTime[0]) return false;
      if (taskNumber === undefined) return true;
      return String(query.queryKey[1]).split(',').includes(String(taskNumber));
    },
  };
}

/** Play, pause or an adjustment: every figure of time on screen, and the task's Registro. */
function timeChanged(event: LiveEvent): QueryFilters[] {
  return [
    taskScreen(event, ['time', 'log']),
    ...boardsOf(event, keys.boardTime),
    taskTimesListing(event),
    byKey(keys.myTimer),
    byKey(keys.timeEntries),
    byKey(keys.teamOverview),
    byKey(keys.projectPages),
  ];
}

/** A comment (its list, the count on the task) or a file (its list, the cards' clip). */
function commentOrFileChanged(event: LiveEvent): QueryFilters[] {
  const isFile = event.type.startsWith('attachment.');
  return [
    taskScreen(event, isFile ? ['attachments', 'log'] : ['comments', 'summary', 'log']),
    ...(isFile ? boardsOf(event, keys.boardTasks) : []),
    byKey(searchKey),
    byKey(keys.projectPages),
  ];
}

/**
 * A board renamed, its columns, access, people, chain rules or column rules changed, or a board
 * added or gone.
 */
function boardChanged(event: LiveEvent): QueryFilters[] {
  return [
    byKey(keys.integrations),
    byKey(keys.boards),
    byKey(keys.boardFavourites),
    byKey(keys.board(event.entityId)),
    // Eu's lists show board and column names; a column renamed or removed changes them.
    byKey(euKeys.tasks),
    byKey(keys.teamOverview),
    byKey(keys.projectPages),
  ];
}

/**
 * The switches over tasks whose "da equipe" follows who shares a team with the reader. Their
 * answers come with every task and card, so only readers holding one there read those again.
 */
const TASK_SWITCHES: readonly PermissionKey[] = ['tasks.edit', 'tasks.delete', 'tasks.assign'];

/** A reader not known yet (undefined) may hold one. */
function reachesTeamTasks(reader: PermissionHolder | undefined): boolean {
  return reader === undefined || TASK_SWITCHES.some((key) => reachOf(reader, key) === 'team');
}

/** Events that change who is of whose team, so what "da equipe" reaches. */
const TEAMMATES_EVENTS = new Set(['team.member_added', 'team.member_removed', 'team.deleted']);

/**
 * The answers that say what the reader may do with a task or person of their team: `canEdit`,
 * `canDelete` and `canUnassign` of every open task, its Planejamento and the cards. The people a
 * board offers (`assignable`) are in the catalogue's `team`, with every other change to a team.
 */
const TEAM_RIGHTS: readonly QueryFilters[] = [
  partsOfTask(undefined, ['summary', 'planning']),
  {
    predicate: ({ queryKey }) =>
      queryKey[0] === 'board' && queryKey[2] === 'tasks' && queryKey[3] === 'column',
  },
];

/** The catalogue: what each kind of company-wide change makes stale. */
const CATALOGUE: Record<string, () => QueryFilters[]> = {
  webhook: () => [byKey(keys.integrations)],
  user: () => [
    byKey(keys.integrations),
    byKey(keys.users),
    byKey(keys.workSchedules),
    byKey(keys.timeOff),
    byKey(keys.followablePeople),
    byKey(keys.teams),
    byKey(keys.permissionProfiles),
    partOfEveryBoard('people'),
  ],
  permission_profile: () => [
    byKey(keys.permissionProfiles),
    byKey(keys.users),
    byKey(keys.integrations),
  ],
  team: () => [
    byKey(keys.teams),
    byKey(keys.users),
    byKey(keys.boards),
    partOfEveryBoard('people'),
  ],
  client: () => [
    byKey(keys.clients),
    byKey(keys.projects),
    byKey(keys.teamOverview),
    byKey(keys.projectPages),
  ],
  project: () => [
    byKey(keys.projects),
    byKey(keys.boards),
    byKey(keys.teamOverview),
    byKey(keys.projectPages),
  ],
  // Rules name types: a renamed type changes what the chain and column rules show.
  task_type: () => [
    byKey(keys.taskTypes),
    partOfEveryBoard('chain-rules'),
    partOfEveryBoard('column-rules'),
    partOfEveryBoard('automations'),
  ],
  // A renamed or recoloured tag shows on every task and card that has it.
  tag: () => [byKey(keys.tags), partsOfTask(undefined, ['summary']), partOfEveryBoard('tasks')],
};

/** The queries `event` makes stale for `reader`. Empty for an event no screen shows. */
function baseQueriesToRefresh(
  event: LiveEvent,
  reader: PermissionHolder | undefined,
): QueryFilters[] {
  const { type, entityType } = event;
  if (type === 'user.automation_set') return [byKey(keys.personalAutomations)];
  // A run changes the counts under each card of Eu › Automações.
  if (type === 'personal_automation.ran') return [byKey(keys.personalAutomations)];
  // A board rule's run: the counts on its card, and the Registro of the task that started it.
  if (type === 'board_automation.ran') {
    return [taskScreen(event, ['log', 'planning']), ...boardsOf(event, keys.boardAutomations)];
  }
  if (type === 'user.api_credentials_regenerated') return [byKey(['profile-api-credentials'])];
  if (type === 'user.task_priorities_set') return [byKey(euKeys.priorities)];
  if (type === 'user.board_favourited' || type === 'user.board_unfavourited') {
    return [byKey(keys.boardFavourites), byKey(keys.boards)];
  }
  if (type === 'notification.read') return [byKey(keys.notifications)];
  if (
    type === 'user.work_schedule_set' ||
    type.startsWith('user.time_off_') ||
    /^(user|company)\.holiday_/.test(type)
  ) {
    return [
      ...CATALOGUE.user!(),
      byKey(keys.holidays),
      byKey(keys.projectPages),
      // When timers count changes, on every task and board.
      partsOfTask(undefined, ['time']),
      partOfEveryBoard('time'),
      byKey(keys.allTasksTime),
      byKey(keys.myTimer),
      byKey(keys.timeEntries),
    ];
  }
  if (entityType === 'justification_reason') return [byKey(keys.justificationReasons)];
  if (type === 'error_group.updated') return [byKey(keys.errorGroups)];
  if (entityType === 'custom_report') return customReportQueriesOf(event.entityId);
  if (type.startsWith('board.automation_')) {
    return boardRuleChanged(event);
  }
  if (type.startsWith('board.')) {
    return [...boardChanged(event), byKey(['task-filter-options']), byKey(keys.allStages)];
  }
  if (type.startsWith('time_entry.')) return timeChanged(event);
  if (type.startsWith('comment.') || type.startsWith('attachment.')) {
    return commentOrFileChanged(event);
  }
  if (PLANNING_EVENTS.has(type)) return planningChanged(event);
  // Compartilhar: a share is a line in the task's Registro; its opening is shown nowhere (the
  // receiver's own tabs follow it through their notification and /auth/me).
  if (type === 'task.shared') return [taskScreen(event, ['log'])];
  if (type === 'task.share_opened') return [];
  if (entityType === 'task') return taskChanged(event);
  const catalogue = CATALOGUE[entityType];
  if (TEAMMATES_EVENTS.has(type) && reachesTeamTasks(reader)) {
    return [...CATALOGUE.team!(), byKey(['task-filter-options']), ...TEAM_RIGHTS];
  }
  return catalogue ? [...catalogue(), byKey(['task-filter-options'])] : [];
}

/**
 * What `event` makes stale on the screens of `reader`, the signed-in person's profile (undefined
 * while it is not known). Balances and suggestions depend on the same sources, including access and
 * team specialities.
 */
export function queriesToRefresh(event: LiveEvent, reader?: PermissionHolder): QueryFilters[] {
  const queries = baseQueriesToRefresh(event, reader);
  if (
    [
      'user.board_favourited',
      'user.board_unfavourited',
      'user.task_priorities_set',
      'user.automation_set',
      'user.api_credentials_regenerated',
    ].includes(event.type)
  )
    return queries;
  // Task events name the capacity they change themselves (taskChanged).
  if (
    /^(board\.|user\.|team\.|project\.|task_type\.|permission_profile\.|company\.)/.test(event.type)
  ) {
    queries.push(byKey(keys.capacity));
    if (/^(user\.|team\.|company\.)/.test(event.type)) queries.push(byKey(keys.teamOverview));
    if (event.entityType === 'team') queries.push(byKey(['team-task-types']));
  }
  return queries;
}
