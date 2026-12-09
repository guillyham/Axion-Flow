// What the scale simulation asks the API, screen by screen, as the web app asks it
// (apps/web/src/api.ts): opening a board and paging its columns, counts and filters, the task
// screen, Eu, Equipes and capacity, reports, search and Perguntar, notifications, and the writes
// people make all day. Each scenario is one screen's requests, sent together as the browser does.
import type { Db } from '@rr/db';
import type { ScalePersonas, ScaleWorld, StageKind } from './scale-data.js';

export type PersonaName = keyof ScalePersonas;

export type ScaleRequest = { method: 'GET' | 'POST' | 'PATCH'; url: string; payload?: unknown };

export type Scenario = {
  /** Stable key, used in the report tables. */
  name: string;
  /** The screen or feature it belongs to. */
  area: string;
  /** Who runs it; reads run for every persona that can open the screen. */
  personas: PersonaName[];
  /** Writes change data; the simulation runs them after the reads and never in the load phase. */
  isWrite: boolean;
  /** The requests of one run; `iteration` lets writes pick a different task each time. */
  requests(iteration: number, persona: PersonaName): ScaleRequest[];
};

/** Task numbers the scenarios use, picked from the generated data. */
export type ScenarioSamples = {
  /** Open tasks in the largest board's Backlog, for moves and bulk actions. */
  largeBacklogNumbers: number[];
  /** A delivered task of the largest board with comments, time and followers: the task screen. */
  busyTaskNumber: number;
  /** Open tasks assigned to the member persona, for timers. */
  memberTaskNumbers: number[];
  /** A task the follower persona follows. */
  followedTaskNumber: number;
};

const ID = (value: string) => encodeURIComponent(value);

export async function pickSamples(db: Db, world: ScaleWorld): Promise<ScenarioSamples> {
  const largest = world.boards[0]!;
  const query = async (text: string, values: unknown[]) =>
    (await db.$client.query<{ number: number }>(text, values)).rows.map((row) => row.number);
  const largeBacklogNumbers = await query(
    `SELECT number FROM tasks WHERE stage_id = $1 ORDER BY position LIMIT 400`,
    [largest.stageIds.backlog],
  );
  const [busyTaskNumber] = await query(
    `SELECT t.number FROM tasks t
     JOIN task_comments c ON c.task_id = t.id
     WHERE t.stage_id = $1
     GROUP BY t.number ORDER BY count(*) DESC, t.number LIMIT 1`,
    [largest.stageIds.delivered],
  );
  const memberTaskNumbers = await query(
    `SELECT t.number FROM tasks t
     JOIN task_assignees a ON a.task_id = t.id AND a.user_id = $1
     JOIN board_stages s ON s.id = t.stage_id AND s.time_behaviour <> 'done'
     ORDER BY t.number DESC LIMIT 50`,
    [world.personas.member.id],
  );
  const [followedTaskNumber] = await query(
    `SELECT t.number FROM tasks t JOIN task_followers f ON f.task_id = t.id AND f.user_id = $1
     ORDER BY t.number DESC LIMIT 1`,
    [world.personas.follower.id],
  );
  return {
    largeBacklogNumbers,
    busyTaskNumber: busyTaskNumber!,
    memberTaskNumbers,
    followedTaskNumber: followedTaskNumber!,
  };
}

/** Every scenario of the simulation, reads first. */
export function buildScenarios(world: ScaleWorld, samples: ScenarioSamples): Scenario[] {
  const largest = world.boards[0]!;
  const sprint = world.boards.find((board) => board.kind === 'sprint') ?? largest;
  const regular = world.boards.find((board) => board.kind === 'regular')!;
  const personaId = (persona: PersonaName) => world.personas[persona].id;
  const boardReaders: PersonaName[] = ['admin', 'manager', 'member', 'guest'];
  const everyone: PersonaName[] = [...boardReaders, 'follower'];
  const people: PersonaName[] = ['admin', 'manager', 'member'];
  const today = new Date().toISOString().slice(0, 10);
  const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);

  const boardOpen = (board: ScaleWorld['boards'][number]) => () =>
    boardOpenRequests(board.id, board.stageIds);
  const read = (url: string): ScaleRequest => ({ method: 'GET', url });

  const reads: Scenario[] = [
    {
      name: 'board.open.largest',
      area: 'Board',
      personas: boardReaders,
      isWrite: false,
      requests: boardOpen(largest),
    },
    {
      name: 'board.open.sprint',
      area: 'Board',
      personas: boardReaders,
      isWrite: false,
      requests: boardOpen(sprint),
    },
    {
      name: 'board.open.regular',
      area: 'Board',
      // The guest persona is a member of this board; the manager's team is not on it.
      personas: ['admin', 'guest'],
      isWrite: false,
      requests: boardOpen(regular),
    },
    {
      name: 'board.done-page.100',
      area: 'Board',
      personas: boardReaders,
      isWrite: false,
      // The largest page a done column may ask for (PAGE_LIMIT_MAX).
      requests: () => [
        read(
          `/tasks?boardId=${ID(largest.id)}&stageId=${ID(largest.stageIds.delivered)}&order=newestInStage&limit=100`,
        ),
      ],
    },
    {
      name: 'board.counts.filtered',
      area: 'Board',
      personas: boardReaders,
      isWrite: false,
      requests: (_, persona) => [
        read(`/boards/${ID(largest.id)}/task-counts?assignedTo=${ID(personaId(persona))}`),
        read(`/boards/${ID(largest.id)}/task-counts?search=relatório%20cliente`),
        read(`/boards/${ID(largest.id)}/task-counts?urgent=true&stageKind=open`),
      ],
    },
    {
      name: 'board.column.search',
      area: 'Board',
      personas: boardReaders,
      isWrite: false,
      requests: () => [
        read(
          `/tasks?boardId=${ID(largest.id)}&stageId=${ID(largest.stageIds.delivered)}&order=newestInStage&limit=20&search=pagamento`,
        ),
      ],
    },
    {
      name: 'board.time',
      area: 'Board',
      personas: ['admin', 'member'],
      isWrite: false,
      requests: () => [read(`/boards/${ID(sprint.id)}/time`)],
    },
    {
      name: 'board.time.largest',
      area: 'Board',
      personas: ['admin'],
      isWrite: false,
      requests: () => [read(`/boards/${ID(largest.id)}/time`)],
    },
    {
      name: 'boards.list',
      area: 'Board',
      personas: everyone,
      isWrite: false,
      requests: () => [read('/boards'), read('/auth/me'), read('/me/board-favourites')],
    },
    {
      name: 'task.screen',
      area: 'Task screen',
      personas: boardReaders,
      isWrite: false,
      requests: () => taskScreen(samples.busyTaskNumber),
    },
    {
      name: 'task.screen.followed',
      area: 'Task screen',
      personas: ['follower'],
      isWrite: false,
      requests: () => taskScreen(samples.followedTaskNumber),
    },
    {
      name: 'eu.lists',
      area: 'Eu',
      personas: everyone,
      isWrite: false,
      requests: (_, persona) => {
        const me = ID(personaId(persona));
        return [
          read(`/tasks?assignedTo=${me}&stageKind=open&limit=50`),
          read(`/tasks/count?assignedTo=${me}&stageKind=open`),
          read(`/tasks/count?createdBy=${me}&stageKind=open`),
          read(`/tasks/count?followedBy=${me}&stageKind=open`),
          read(`/tasks?followedBy=${me}&stageKind=open&limit=50`),
          read('/me/timer'),
        ];
      },
    },
    {
      name: 'eu.deliveries',
      area: 'Eu',
      personas: people,
      isWrite: false,
      requests: (_, persona) => [
        read(
          `/tasks?assignedTo=${ID(personaId(persona))}&stageKind=done&order=newestInStage&limit=50`,
        ),
      ],
    },
    {
      name: 'equipes.overview',
      area: 'Equipes',
      personas: ['admin', 'manager', 'member'],
      isWrite: false,
      // The screen asks for its people, capacity and tasks apart (2026-12-09).
      requests: () => [
        read('/teams/overview/people'),
        read('/teams/overview/capacity'),
        read('/teams/overview/tasks'),
        read('/teams'),
      ],
    },
    {
      name: 'equipes.week-capacity',
      area: 'Equipes',
      personas: ['admin', 'manager'],
      isWrite: false,
      requests: () => [read(`/users/${ID(personaId('member'))}/capacity`)],
    },
    {
      name: 'sprint.capacity',
      area: 'Sprint',
      personas: ['admin', 'manager', 'member'],
      isWrite: false,
      requests: () => [read(`/boards/${ID(sprint.id)}/capacity`)],
    },
    {
      name: 'sprint.charts',
      area: 'Sprint',
      personas: ['admin', 'member'],
      isWrite: false,
      requests: () => [read(`/boards/${ID(sprint.id)}/charts`)],
    },
    {
      name: 'reports.hours.month',
      area: 'Reports',
      personas: ['admin'],
      isWrite: false,
      requests: () => [
        read('/reports/options'),
        { method: 'POST', url: '/reports/hours', payload: { from: monthAgo, to: today } },
      ],
    },
    {
      name: 'reports.hours.year',
      area: 'Reports',
      personas: ['admin'],
      isWrite: false,
      requests: () => [
        { method: 'POST', url: '/reports/hours', payload: { from: yearAgo, to: today } },
      ],
    },
    {
      name: 'reports.timesheet.month',
      area: 'Reports',
      personas: ['admin'],
      isWrite: false,
      requests: () => [
        { method: 'POST', url: '/reports/timesheet', payload: { from: monthAgo, to: today } },
      ],
    },
    {
      name: 'company.task-table',
      area: 'Empresa',
      personas: ['admin', 'member'],
      isWrite: false,
      requests: () => [
        read('/tasks/table'),
        read('/projects/summaries'),
        read('/clients/summaries'),
      ],
    },
    {
      name: 'search.global',
      area: 'Search',
      personas: everyone,
      isWrite: false,
      requests: () => [read('/search?q=relat%C3%B3rio%20cliente')],
    },
    {
      name: 'search.tasks-page',
      area: 'Search',
      personas: everyone,
      isWrite: false,
      requests: () => [read('/search/tasks?q=login%20sso&limit=20')],
    },
    {
      name: 'search.by-number',
      area: 'Search',
      personas: boardReaders,
      isWrite: false,
      requests: () => [read(`/search?q=${samples.busyTaskNumber}`)],
    },
    {
      name: 'ask.history',
      area: 'Perguntar',
      personas: everyone,
      isWrite: false,
      requests: () => [
        read('/ask?q=quando%20foi%20entregue%20a%20integra%C3%A7%C3%A3o%20de%20pagamento'),
      ],
    },
    {
      name: 'ask.task-number',
      area: 'Perguntar',
      personas: boardReaders,
      isWrite: false,
      requests: () => [read(`/ask?q=quem%20entregou%20a%20${samples.busyTaskNumber}`)],
    },
    {
      name: 'notifications',
      area: 'Notifications',
      personas: everyone,
      isWrite: false,
      requests: () => [read('/notifications?limit=30')],
    },
    {
      name: 'people.pickers',
      area: 'Pickers',
      personas: ['admin', 'member'],
      isWrite: false,
      requests: () => [
        read('/users'),
        read('/people/followable'),
        // As the board's filter panel asks (api.ts): the board as the scope, no filter yet.
        read(`/tasks/filter-options?scope=${ID(JSON.stringify({ boardIds: largest.id }))}`),
      ],
    },
    {
      // Empresa › Tarefas' filter panel: the choices across every task the person sees.
      name: 'company.filter-options',
      area: 'Empresa',
      personas: ['admin', 'member'],
      isWrite: false,
      requests: () => [read('/tasks/filter-options')],
    },
  ];

  // Moves take the first half of the sampled Backlog tasks, bulk actions the second half.
  const backlogHalf = Math.floor(samples.largeBacklogNumbers.length / 2);
  let moveIndex = 0;
  let bulkIndex = 0;
  let timerIndex = 0;
  const writes: Scenario[] = [
    {
      name: 'write.create-task',
      area: 'Writes',
      personas: ['admin', 'member'],
      isWrite: true,
      requests: (iteration) => [
        {
          method: 'POST',
          url: '/tasks',
          payload: { boardId: largest.id, title: `Tarefa simulada ${iteration}` },
        },
      ],
    },
    {
      name: 'write.move',
      area: 'Writes',
      personas: ['admin', 'member'],
      isWrite: true,
      requests: () => {
        const number = samples.largeBacklogNumbers[moveIndex++ % backlogHalf]!;
        return [
          {
            method: 'POST',
            url: `/tasks/${number}/move`,
            payload: { stageId: largest.stageIds.doing },
          },
        ];
      },
    },
    {
      name: 'write.comment',
      area: 'Writes',
      personas: ['admin', 'member', 'follower'],
      isWrite: true,
      requests: (iteration, persona) => [
        {
          method: 'POST',
          url: `/tasks/${persona === 'follower' ? samples.followedTaskNumber : samples.busyTaskNumber}/comments`,
          payload: { body: `Comentário simulado ${iteration}` },
        },
      ],
    },
    {
      name: 'write.timer',
      area: 'Writes',
      personas: ['member'],
      isWrite: true,
      requests: () => {
        const number = samples.memberTaskNumbers[timerIndex++ % samples.memberTaskNumbers.length]!;
        return [
          { method: 'POST', url: `/tasks/${number}/timer/start` },
          { method: 'POST', url: `/tasks/${number}/timer/pause` },
        ];
      },
    },
    {
      name: 'write.bulk-urgent',
      area: 'Writes',
      personas: ['admin'],
      isWrite: true,
      requests: (iteration) => {
        const bulkTasks = samples.largeBacklogNumbers.slice(backlogHalf);
        const numbers = Array.from(
          { length: Math.min(50, bulkTasks.length) },
          (_, offset) => bulkTasks[(bulkIndex + offset) % bulkTasks.length]!,
        );
        bulkIndex += numbers.length;
        return [
          {
            method: 'POST',
            url: '/tasks/bulk',
            payload: { numbers, action: { kind: 'setUrgent', isUrgent: iteration % 2 === 0 } },
          },
        ];
      },
    },
    {
      name: 'write.organize-column',
      area: 'Writes',
      personas: ['admin'],
      isWrite: true,
      // Organizar coluna on the largest board's Backlog: urgent first, then two task types.
      requests: () => [
        {
          method: 'POST',
          url: `/stages/${ID(largest.stageIds.backlog)}/organize`,
          payload: { order: ['urgent'] },
        },
      ],
    },
  ];
  return [...reads, ...writes];
}

/**
 * Opening a board: the board, its counts, the cards' time (apps/web/src/time/useCardTime.ts reads
 * the whole board's) and the first page of each column, newest first in the done ones.
 */
export function boardOpenRequests(
  boardId: string,
  stageIds: Record<StageKind, string>,
): ScaleRequest[] {
  const board = ID(boardId);
  return [
    { method: 'GET', url: `/boards/${board}` },
    { method: 'GET', url: `/boards/${board}/task-counts` },
    { method: 'GET', url: `/boards/${board}/blocked-task-count` },
    { method: 'GET', url: `/boards/${board}/time` },
    ...(['backlog', 'doing', 'review'] as const).map((stage) => ({
      method: 'GET' as const,
      url: `/tasks?boardId=${board}&stageId=${ID(stageIds[stage])}&limit=30`,
    })),
    ...(['delivered', 'aborted'] as const).map((stage) => ({
      method: 'GET' as const,
      url: `/tasks?boardId=${board}&stageId=${ID(stageIds[stage])}&order=newestInStage&limit=20`,
    })),
  ];
}

/** The task screen's requests: the task, its comments, time, chain history and log. */
export function taskScreen(number: number): ScaleRequest[] {
  return [
    { method: 'GET', url: `/tasks/${number}` },
    { method: 'GET', url: `/tasks/${number}/comments` },
    { method: 'GET', url: `/tasks/${number}/time` },
    { method: 'GET', url: `/tasks/${number}/time/days` },
    { method: 'GET', url: `/tasks/${number}/history?chain=true` },
    { method: 'GET', url: `/tasks/${number}/log?limit=50` },
    { method: 'GET', url: `/tasks/${number}/followers` },
    { method: 'GET', url: `/tasks/${number}/attachments` },
  ];
}
