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

export const RUNRUNIT_API_URL = 'https://runrun.it/api/v1.0';

export const DEFAULT_PAUSE_MS = 800;
const REQUEST_TIMEOUT_MS = 60_000;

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

  async function send(path: string): Promise<unknown> {
    if (rateLimitedAt !== null) throw new RunrunitRateLimitError(rateLimitedAt);
    if (requestCount > 0) await sleep(pauseMs);
    requestCount += 1;

    const response = await fetch(`${baseUrl}${path}`, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new RunrunitError(
        path,
        response.status,
        `Runrun.it answered GET ${path} with a redirect (${response.status}); not followed`,
      );
    }
    if (response.status === 429) {
      rateLimitedAt = path;
      throw new RunrunitRateLimitError(path);
    }
    if (!response.ok) {
      throw new RunrunitError(
        path,
        response.status,
        `Runrun.it answered GET ${path} with ${response.status}`,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new RunrunitError(path, response.status, `Runrun.it sent GET ${path} invalid JSON`);
    }
  }

  return {
    get(path) {
      const request = queue.then(() => send(path));
      // The next request waits for this one to settle, whether it worked or not.
      queue = request.catch(() => {});
      return request;
    },
    get requestCount() {
      return requestCount;
    },
  };
}
