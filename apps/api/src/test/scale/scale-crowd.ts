// The crowd: many of the company's people using the app at the same time, each as themself. Every
// simulated person logs in with their own account and goes from screen to screen as people do:
// mostly their own boards and Eu, now and then a task, a search, Perguntar or the notifications,
// with a pause between screens ("think time"). Unlike the personas' phases, every request here is
// made by a different person with their own boards, teams and tasks, so the visibility rules,
// caches and pool see the variety a real working day brings.
import type { Db } from '@rr/db';
import type { FastifyInstance } from 'fastify';
import { TEST_PASSWORD, loginAs } from '../helpers.js';
import type { StageKind } from './scale-data.js';
import { percentiles, sendRun, type Percentiles } from './scale-measure.js';
import { boardOpenRequests, taskScreen, type ScaleRequest } from './scale-scenarios.js';

export type CrowdOptions = {
  /** How many people use the app at once. */
  people: number;
  seconds: number;
  /** Average pause between two screens of one person, in milliseconds (half to one and a half). */
  thinkMs: number;
};

export type CrowdResult = {
  people: number;
  seconds: number;
  thinkMs: number;
  screens: number;
  requests: number;
  /** Screens opened per second, all people together. */
  screensPerSecond: number;
  failures: number;
  firstFailure?: string;
  timings: { screen: string; timing: Percentiles }[];
};

/** One person of the crowd: who they are and the board and task their day revolves around. */
type CrowdPerson = {
  id: string;
  role: string;
  cookie: string;
  boardId: string;
  stageIds: Record<StageKind, string>;
  taskNumber: number;
};

/** The screens a person opens, with how often (weights add up to 100). */
const SCREENS: { name: string; weight: number; requests(person: CrowdPerson): ScaleRequest[] }[] = [
  {
    name: 'crowd.board',
    weight: 35,
    requests: (person) => boardOpenRequests(person.boardId, person.stageIds),
  },
  {
    name: 'crowd.eu',
    weight: 20,
    requests: (person) => [
      { method: 'GET', url: `/tasks?assignedTo=${person.id}&stageKind=open&limit=50` },
      { method: 'GET', url: `/tasks/count?assignedTo=${person.id}&stageKind=open` },
      { method: 'GET', url: `/tasks/count?createdBy=${person.id}&stageKind=open` },
      { method: 'GET', url: `/tasks/count?followedBy=${person.id}&stageKind=open` },
      { method: 'GET', url: '/me/timer' },
    ],
  },
  { name: 'crowd.task', weight: 20, requests: (person) => taskScreen(person.taskNumber) },
  {
    name: 'crowd.notifications',
    weight: 10,
    requests: () => [{ method: 'GET', url: '/notifications?limit=30' }],
  },
  {
    name: 'crowd.boards-list',
    weight: 7,
    requests: () => [
      { method: 'GET', url: '/boards' },
      { method: 'GET', url: '/me/board-favourites' },
    ],
  },
  {
    name: 'crowd.search',
    weight: 5,
    requests: () => [{ method: 'GET', url: '/search?q=relat%C3%B3rio%20pagamento' }],
  },
  {
    name: 'crowd.ask',
    weight: 3,
    requests: (person) => [
      { method: 'GET', url: `/ask?q=quem%20entregou%20a%20${person.taskNumber}` },
    ],
  },
];

/**
 * The first `count` generated people (by number, so the same ones every run), each with a board
 * they see (one of their teams' boards, or for a guest a board they are a member of) and a task on
 * it, logged in.
 */
async function joinCrowd(app: FastifyInstance, db: Db, companyId: string, count: number) {
  const { rows } = await db.$client.query<{
    id: string;
    role: string;
    username: string;
    board_id: string;
    stage_ids: Record<StageKind, string>;
    task_number: number;
  }>(
    `SELECT u.id, u.role::text AS role, u.username, board.id AS board_id,
            (SELECT jsonb_object_agg(CASE s.position WHEN 'a0' THEN 'backlog' WHEN 'a1' THEN 'doing'
                                       WHEN 'a2' THEN 'review' WHEN 'a3' THEN 'delivered'
                                       ELSE 'aborted' END, s.id)
             FROM board_stages s WHERE s.board_id = board.id) AS stage_ids,
            (SELECT t.number FROM tasks t WHERE t.board_id = board.id
             ORDER BY t.number DESC LIMIT 1) AS task_number
     FROM users u
     CROSS JOIN LATERAL (
       SELECT b.id FROM boards b
       WHERE EXISTS (SELECT 1 FROM board_members m WHERE m.board_id = b.id AND m.user_id = u.id)
          OR (u.role <> 'guest' AND EXISTS (
                SELECT 1 FROM board_teams bt JOIN team_members tm ON tm.team_id = bt.team_id
                WHERE bt.board_id = b.id AND tm.user_id = u.id))
       ORDER BY b.id LIMIT 1) AS board
     WHERE u.company_id = $1 AND u.username COLLATE "C" LIKE 'pessoa-%'
     ORDER BY substring(u.username FROM 8)::int
     LIMIT $2`,
    [companyId, count],
  );
  const crowd: CrowdPerson[] = [];
  for (const row of rows)
    crowd.push({
      id: row.id,
      role: row.role,
      cookie: await loginAs(app, { username: row.username, password: TEST_PASSWORD }),
      boardId: row.board_id,
      stageIds: row.stage_ids,
      taskNumber: row.task_number,
    });
  return crowd;
}

/** Picks a screen by its weight, the same sequence for the same person and step. */
function screenFor(personIndex: number, step: number) {
  let ticket = (personIndex * 7919 + step * 104_729) % 100;
  for (const screen of SCREENS) {
    if (ticket < screen.weight) return screen;
    ticket -= screen.weight;
  }
  return SCREENS[0]!;
}

export async function runCrowd(
  app: FastifyInstance,
  db: Db,
  companyId: string,
  options: CrowdOptions,
): Promise<CrowdResult> {
  const crowd = await joinCrowd(app, db, companyId, options.people);
  const samples = new Map<string, number[]>();
  let screens = 0;
  let requests = 0;
  let failures = 0;
  let firstFailure: string | undefined;
  const started = performance.now();
  const deadline = started + options.seconds * 1000;
  const personDay = async (person: CrowdPerson, index: number) => {
    // People do not all arrive at the same instant: each starts within the first think time.
    await pause(((index * 37) % 100) * (options.thinkMs / 100));
    for (let step = 0; performance.now() < deadline; step++) {
      const screen = screenFor(index, step);
      const screenRequests = screen.requests(person);
      const run = await sendRun(app, person.cookie, screenRequests);
      samples.set(screen.name, [...(samples.get(screen.name) ?? []), run.ms]);
      screens++;
      requests += screenRequests.length;
      if (run.failure) {
        failures++;
        firstFailure ??= `${person.role}: ${run.failure}`;
      }
      const think = options.thinkMs * (0.5 + ((index + step * 13) % 100) / 100);
      await pause(think);
    }
  };
  await Promise.all(crowd.map((person, index) => personDay(person, index)));
  const elapsedSeconds = (performance.now() - started) / 1000;
  return {
    people: crowd.length,
    seconds: options.seconds,
    thinkMs: options.thinkMs,
    screens,
    requests,
    screensPerSecond: Math.round((screens / elapsedSeconds) * 10) / 10,
    failures,
    ...(firstFailure === undefined ? {} : { firstFailure }),
    timings: [...samples].map(([screen, values]) => ({ screen, timing: percentiles(values) })),
  };
}

function pause(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
