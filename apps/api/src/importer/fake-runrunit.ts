// A stand-in for the Runrun.it API, for the importer tests: it answers from the saved fixtures
// in `fixtures/runrunit/` (synthetic contract examples). Tests never reach the
// real API.
import { readFileSync } from 'node:fs';
import { openProgressFile } from './import-progress.js';
import { createCachedSource } from './response-cache.js';
import { createRunrunitClient } from './runrunit-client.js';

export function fixture<T = unknown>(name: string): T {
  const url = new URL(`./fixtures/runrunit/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as T;
}

/** The saved answer, or `fallback` when no fixture has that name. */
function fixtureOr(name: string, fallback: unknown): unknown {
  try {
    return fixture(name);
  } catch {
    return fallback;
  }
}

const LIST_RESOURCES = ['users', 'teams', 'clients', 'projects', 'boards', 'tasks'];

export type FakeOptions = {
  /** Lists to answer instead of the fixtures, by resource: all records, paged 100 at a time. */
  lists?: Partial<Record<string, unknown[]>>;
  /** Descriptions (GET /tasks/:id/description) instead of the fixtures, by Runrun.it task id. */
  descriptions?: Record<number, unknown>;
  /** Stages (GET /boards/:id/stages) instead of the fixtures, by Runrun.it board id. */
  stages?: Record<number, unknown[]>;
  /** Answer 429 to this request (1 is the first) and to every one after it. */
  rateLimitAt?: number;
  /** Paths answered 404, as Runrun.it does for a task deleted or hidden since it was listed. */
  notFound?: string[];
  /** GET /reports/time_worked's lines (filtered by the period asked) and its `others`. */
  timeReport?: unknown[];
  timeReportOthers?: unknown[];
  /** GET /work_periods: timer periods, filtered by `task_id` or `user_id` (one is required). */
  workPeriods?: unknown[];
  /** GET /manual_work_periods: typed entries, filtered by `task_id`, paged by 2. */
  typedEntries?: unknown[];
  /**
   * Without `from`/`before`, only typed entries on or after this day come back: Runrun.it's
   * documentation says the default window is the last month.
   */
  typedEntriesWithoutDatesFrom?: string;
};

/** The fake's page size for typed entries: small, so tests see several pages. */
const TYPED_PAGE_SIZE = 2;

type Dated = { task_id?: number; user_id?: string; date?: string; date_to_apply?: string };

function timeAnswer(path: string, url: URL, options: FakeOptions): unknown {
  const query = url.searchParams;
  if (path === '/reports/time_worked') {
    const from = query.get('period_start') ?? '';
    const to = query.get('period_end') ?? '';
    const result = ((options.timeReport ?? []) as Dated[]).filter(
      (row) => row.date! >= from && row.date! <= to,
    );
    return {
      meta: { period_start: from, period_end: to, unit: 'day' },
      result,
      others: options.timeReportOthers ?? [],
    };
  }
  if (path === '/work_periods') {
    return ((options.workPeriods ?? []) as Dated[]).filter(
      (period) =>
        (!query.has('task_id') || String(period.task_id) === query.get('task_id')) &&
        (!query.has('user_id') || period.user_id === query.get('user_id')),
    );
  }
  const taskEntries = ((options.typedEntries ?? []) as Dated[]).filter(
    (entry) => !query.has('task_id') || String(entry.task_id) === query.get('task_id'),
  );
  const from = query.get('from');
  const before = query.get('before');
  const window =
    from !== null && before !== null
      ? taskEntries.filter((entry) => entry.date_to_apply! >= from && entry.date_to_apply! < before)
      : taskEntries.filter(
          (entry) => entry.date_to_apply! >= (options.typedEntriesWithoutDatesFrom ?? ''),
        );
  const page = Number(query.get('page') ?? '1');
  return window.slice((page - 1) * TYPED_PAGE_SIZE, page * TYPED_PAGE_SIZE);
}

const TIME_PATHS = ['/reports/time_worked', '/work_periods', '/manual_work_periods'];

function listAnswer(resource: string, url: URL, options: FakeOptions): unknown[] {
  const all = (options.lists?.[resource] ??
    (resource === 'task_types' ? fixtureOr('../task_types', []) : fixture(resource))) as unknown[];
  // Runrun.it filters GET /tasks by `board_id` (checked against the real API).
  const boardId = url.searchParams.get('board_id');
  const records =
    boardId === null
      ? all
      : all.filter((record) => String((record as { board_id?: number }).board_id) === boardId);
  const page = Number(url.searchParams.get('page') ?? '1');
  const limit = Number(url.searchParams.get('limit') ?? '100');
  return records.slice((page - 1) * limit, page * limit);
}

function answerFor(url: URL, options: FakeOptions): unknown {
  const path = url.pathname.replace(/^\/api\/v1\.0/, '');
  const resource = path.slice(1);
  if (LIST_RESOURCES.includes(resource) || resource === 'task_types') {
    return listAnswer(resource, url, options);
  }
  const stages = /^\/boards\/(\d+)\/stages$/.exec(path);
  if (stages) {
    return options.stages?.[Number(stages[1])] ?? fixtureOr(`board_${stages[1]}_stages`, []);
  }
  const comments = /^\/tasks\/(\d+)\/comments$/.exec(path);
  if (comments)
    return url.searchParams.has('before_id') ? [] : fixtureOr(`task_${comments[1]}_comments`, []);
  // The description has an address of its own: GET /tasks/:id carries none.
  const description = /^\/tasks\/(\d+)\/description$/.exec(path);
  if (description) {
    const id = Number(description[1]);
    return (
      options.descriptions?.[id] ?? fixtureOr(`task_${id}_description`, { id, description: null })
    );
  }
  if (TIME_PATHS.includes(path)) return timeAnswer(path, url, options);
  throw new Error(`The fake Runrun.it has no answer for ${path}`);
}

/** The App-Key and User-Token the fake API takes; any other pair gets 401, as Runrun.it answers. */
export const FAKE_APP_KEY = 'test-app-key';
export const FAKE_USER_TOKEN = 'test-user-token';

/**
 * The fake API as a `fetch`: what a client (or the API, in place of the real network) is given.
 * Every path asked goes into `requests`.
 */
export function fakeRunrunitFetch(
  options: FakeOptions = {},
  requests: string[] = [],
): typeof globalThis.fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/api\/v1\.0/, '');
    requests.push(`${path}${url.search}`);
    const headers = new Headers(init?.headers);
    if (headers.get('App-Key') !== FAKE_APP_KEY || headers.get('User-Token') !== FAKE_USER_TOKEN) {
      return new Response('{"error":"Invalid credentials"}', { status: 401 });
    }
    if (options.rateLimitAt !== undefined && requests.length >= options.rateLimitAt) {
      return new Response('{"error":"Too many requests"}', { status: 429 });
    }
    // Checked against the real API (2026-12-10): GET /work_periods with no filter is refused.
    if (
      path === '/work_periods' &&
      !url.searchParams.has('task_id') &&
      !url.searchParams.has('user_id')
    ) {
      return new Response('', { status: 400 });
    }
    if (options.notFound?.includes(path)) {
      return new Response('{"error":"Not found"}', { status: 404 });
    }
    return new Response(JSON.stringify(answerFor(url, options)), { status: 200 });
  };
}

/** A Runrun.it client on the fake API, with no pauses. `requests` lists every path asked. */
export function fakeRunrunitClient(options: FakeOptions = {}) {
  const requests: string[] = [];
  const client = createRunrunitClient({
    appKey: FAKE_APP_KEY,
    userToken: FAKE_USER_TOKEN,
    sleep: async () => {},
    fetch: fakeRunrunitFetch(options, requests),
  });
  return { client, requests };
}

/** The cache and progress of `dir`, reading through a fake client. */
export async function fakeSource(dir: string, options: FakeOptions & { refresh?: boolean } = {}) {
  const { client, requests } = fakeRunrunitClient(options);
  const source = createCachedSource({ client, dir, refresh: options.refresh ?? false });
  const progress = await openProgressFile(dir);
  return { source, progress, requests };
}
