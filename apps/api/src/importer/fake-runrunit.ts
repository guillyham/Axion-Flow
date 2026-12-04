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
};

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
  throw new Error(`The fake Runrun.it has no answer for ${path}`);
}

/** A Runrun.it client on the fake API, with no pauses. `requests` lists every path asked. */
export function fakeRunrunitClient(options: FakeOptions = {}) {
  const requests: string[] = [];
  const client = createRunrunitClient({
    appKey: 'test-app-key',
    userToken: 'test-user-token',
    sleep: async () => {},
    fetch: async (input) => {
      const url = new URL(String(input));
      requests.push(`${url.pathname.replace(/^\/api\/v1\.0/, '')}${url.search}`);
      if (options.rateLimitAt !== undefined && requests.length >= options.rateLimitAt) {
        return new Response('{"error":"Too many requests"}', { status: 429 });
      }
      if (options.notFound?.includes(url.pathname.replace(/^\/api\/v1\.0/, ''))) {
        return new Response('{"error":"Not found"}', { status: 404 });
      }
      return new Response(JSON.stringify(answerFor(url, options)), { status: 200 });
    },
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
