// A read-only client for the Runrun.it API (spec §10), for the importer.
//
// The user asked that we never bombard Runrun.it: this client only sends GET, one request at a
// time, waits `pauseMs` between requests, and stops for good at the first 429 (rate limited),
// so a run never pushes on after Runrun.it has said "slow down". The default pause (0.8 s) keeps a
// run at 75 requests a minute or fewer, under Runrun.it's limit of 100, however fast it answers:
// half a second still went over it on the owner's server import (2026-12-08). Going over that
// limit costs only a stop: the run resumes where it stopped.
//
// The App-Key and User-Token go only into the request headers: no message, error or log line
// built here contains them. They go only to `baseUrl` itself: a redirect is never followed (it
// would carry the headers to wherever it points), it stops the request as an error.
//
// A file is the one answer that has to come from elsewhere: GET /documents/:id/download redirects
// to a signed link (valid for an hour) of the cloud storage that holds it. `download` asks that
// link itself, without the credentials, and only on the storage services Runrun.it uses.
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';

export const RUNRUNIT_API_URL = 'https://runrun.it/api/v1.0';

export const DEFAULT_PAUSE_MS = 800;
const REQUEST_TIMEOUT_MS = 60_000;
/** For a whole file, its bytes included. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

/** Where Runrun.it keeps files: Oracle's object storage today, Amazon S3 in its API's documentation. */
const STORAGE_DOMAINS = ['oraclecloud.com', 'amazonaws.com'];

export type RunrunitClientOptions = {
  appKey: string;
  userToken: string;
  /** Defaults to the real API; tests never reach it, they pass `fetch`. */
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  /** The wait between two requests. */
  pauseMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

export type RunrunitClient = {
  /** GETs `path` (e.g. `/task_types`) and returns the parsed JSON body. */
  get(path: string): Promise<unknown>;
  /** GETs the file `path` (`/documents/:id/download`) redirects to, as a stream of its bytes. */
  download(path: string): Promise<Readable>;
  /** How many requests this client has sent so far. */
  readonly requestCount: number;
};

/** Runrun.it answered with an error status, or the answer could not be read. */
export class RunrunitError extends Error {
  constructor(
    readonly path: string,
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'RunrunitError';
  }
}

/** Runrun.it answered 429. The client that got it sends nothing more. */
export class RunrunitRateLimitError extends RunrunitError {
  constructor(path: string) {
    super(path, 429, `Runrun.it rate-limited GET ${path} (429); stopped, nothing more is sent`);
    this.name = 'RunrunitRateLimitError';
  }
}

/** Runrun.it has no such thing for us any more: it answers 404 or, for a deleted task's parts, 403. */
export function isGoneFromRunrunit(error: unknown): boolean {
  return error instanceof RunrunitError && (error.status === 404 || error.status === 403);
}

/** The address a redirect names, when it is a file in Runrun.it's storage; otherwise null. */
function storageLink(location: string | null): string | null {
  if (location === null || !URL.canParse(location)) return null;
  const { protocol, hostname } = new URL(location);
  const isStorage = STORAGE_DOMAINS.some((domain) => hostname.endsWith(`.${domain}`));
  return protocol === 'https:' && isStorage ? location : null;
}

const isRedirect = (response: Response) => response.status >= 300 && response.status < 400;

const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createRunrunitClient(options: RunrunitClientOptions): RunrunitClient {
  if (!options.appKey) throw new Error('RUNRUNIT_APP_KEY is not set');
  if (!options.userToken) throw new Error('RUNRUNIT_USER_TOKEN is not set');

  const baseUrl = options.baseUrl ?? RUNRUNIT_API_URL;
  const fetch = options.fetch ?? globalThis.fetch;
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS;
  const sleep = options.sleep ?? sleepFor;
  const headers = {
    Accept: 'application/json',
    'App-Key': options.appKey,
    'User-Token': options.userToken,
  };

  let requestCount = 0;
  let rateLimitedAt: string | null = null;
  // Each request waits for the one before it, so at most one is ever in flight.
  let queue: Promise<unknown> = Promise.resolve();

  /** One request to Runrun.it, after the pause. A 429 stops this client for good. */
  async function ask(path: string): Promise<Response> {
    if (rateLimitedAt !== null) throw new RunrunitRateLimitError(rateLimitedAt);
    if (requestCount > 0) await sleep(pauseMs);
    requestCount += 1;

    const response = await fetch(`${baseUrl}${path}`, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 429) {
      rateLimitedAt = path;
      throw new RunrunitRateLimitError(path);
    }
    if (!response.ok && !isRedirect(response)) {
      throw new RunrunitError(
        path,
        response.status,
        `Runrun.it answered GET ${path} with ${response.status}`,
      );
    }
    return response;
  }

  async function readJson(path: string): Promise<unknown> {
    const response = await ask(path);
    if (isRedirect(response)) {
      throw new RunrunitError(
        path,
        response.status,
        `Runrun.it answered GET ${path} with a redirect (${response.status}); not followed`,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new RunrunitError(path, response.status, `Runrun.it sent GET ${path} invalid JSON`);
    }
  }

  async function openFile(path: string): Promise<Readable> {
    const redirect = await ask(path);
    const link = storageLink(redirect.headers.get('Location'));
    if (link === null) {
      throw new RunrunitError(
        path,
        redirect.status,
        `Runrun.it answered GET ${path} without a link to its file storage`,
      );
    }
    // No headers of ours: the link is signed, and the storage is not Runrun.it.
    const file = await fetch(link, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (file.status !== 200 || file.body === null) {
      throw new RunrunitError(
        path,
        file.status,
        `Runrun.it's file storage answered GET ${path} with ${file.status}`,
      );
    }
    return Readable.fromWeb(file.body as ReadableStream);
  }

  /** Runs `request` after the ones before it have settled, whether they worked or not. */
  function inTurn<T>(request: () => Promise<T>): Promise<T> {
    const turn = queue.then(request);
    queue = turn.catch(() => {});
    return turn;
  }

  return {
    get: (path) => inTurn(() => readJson(path)),
    download: (path) => inTurn(() => openFile(path)),
    get requestCount() {
      return requestCount;
    },
  };
}
