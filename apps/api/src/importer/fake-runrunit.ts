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

/** A file's metadata, as GET /tasks/:id/documents lists it (only the fields the importer uses). */
export type FakeDocument = {
  id: number;
  file_name?: string | null;
  file_size?: number | null;
  file_content_type?: string | null;
  uploaded_at?: string | null;
  uploader_id?: string | null;
  uploader_name?: string | null;
  remote_id?: string | null;
};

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
  /** The files of a task (GET /tasks/:id/documents) instead of the fixtures, by task id. */
  documents?: Record<number, FakeDocument[]>;
  /** The files that are images in descriptions: GET /documents/:id, and no task lists them. */
  descriptionDocuments?: FakeDocument[];
  /** What the storage sends for a file, by document id; by default as many bytes as its size. */
  fileContents?: Record<number, string>;
  /** Documents whose bytes the storage no longer has (404). */
  missingFiles?: number[];
  /** Stages (GET /boards/:id/stages) instead of the fixtures, by Runrun.it board id. */
  stages?: Record<number, unknown[]>;
  /** Answer 429 to this request (1 is the first) and to every one after it. */
  rateLimitAt?: number;
  /** Paths answered 404, as Runrun.it does for a task deleted or hidden since it was listed. */
  notFound?: string[];
  /** Paths answered 403, as Runrun.it does for the parts of a task deleted there. */
  forbidden?: string[];
  /** GET /reports/time_worked's lines (filtered by the period asked) and its `others`. */
  timeReport?: unknown[];
  timeReportOthers?: unknown[];
};

type Dated = { date?: string };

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
  throw new Error(`The fake Runrun.it has no answer for ${path}`);
}

const TIME_PATHS = ['/reports/time_worked'];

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

const documentsOfTask = (taskId: number, options: FakeOptions) =>
  options.documents?.[taskId] ?? (fixtureOr(`task_${taskId}_documents`, []) as FakeDocument[]);

/** Any file the fake knows, by its document id. */
function documentOf(id: number, options: FakeOptions): FakeDocument {
  const all = [
    ...(options.descriptionDocuments ?? []),
    ...Object.values(options.documents ?? {}).flat(),
    ...documentsOfTask(64068, options),
  ];
  const found = all.find((document) => document.id === id);
  if (!found) throw new Error(`The fake Runrun.it has no document ${id}`);
  return found;
}

/** The fake storage, a host of its own like the real one. */
const STORAGE_URL = 'https://files.objectstorage.example.oraclecloud.com/';

/** The file behind a signed link. The storage must never see the credentials. */
function storageAnswer(url: URL, headers: Headers, options: FakeOptions): Response {
  if (headers.has('App-Key') || headers.has('User-Token')) {
    throw new Error('The credentials were sent to the file storage');
  }
  const id = Number(url.pathname.slice(1));
  if (options.missingFiles?.includes(id)) return new Response('No such file', { status: 404 });
  const content = options.fileContents?.[id] ?? 'x'.repeat(documentOf(id, options).file_size ?? 0);
  return new Response(content, { status: 200 });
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
  const documents = /^\/tasks\/(\d+)\/documents$/.exec(path);
  if (documents) return documentsOfTask(Number(documents[1]), options);
  const document = /^\/documents\/(\d+)$/.exec(path);
  if (document) return documentOf(Number(document[1]), options);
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
    const headers = new Headers(init?.headers);
    if (url.href.startsWith(STORAGE_URL)) return storageAnswer(url, headers, options);
    const path = url.pathname.replace(/^\/api\/v1\.0/, '');
    requests.push(`${path}${url.search}`);
    if (headers.get('App-Key') !== FAKE_APP_KEY || headers.get('User-Token') !== FAKE_USER_TOKEN) {
      return new Response('{"error":"Invalid credentials"}', { status: 401 });
    }
    if (options.rateLimitAt !== undefined && requests.length >= options.rateLimitAt) {
      return new Response('{"error":"Too many requests"}', { status: 429 });
    }
    if (options.notFound?.includes(path)) {
      return new Response('{"error":"Not found"}', { status: 404 });
    }
    if (options.forbidden?.includes(path)) {
      return new Response('{"error":"Forbidden"}', { status: 403 });
    }
    const download = /^\/documents\/(\d+)\/download$/.exec(path);
    if (download) {
      return new Response(null, {
        status: 302,
        headers: { Location: `${STORAGE_URL}${download[1]}?X-Amz-Signature=synthetic` },
      });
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
