// Notices when the API lags and writes it to the lag log (lag-log.ts):
// - `slow_request`: an answer that took `slowRequestMs` or more;
// - `abandoned_request`: the browser gave up waiting after that long;
// - `server_strain`: a sample, every `sampleEveryMs`, that found something wrong: a request still
//   running past the limit, the process stuck, queries queueing for a connection, or a CPU limit
//   reached. A calm server writes nothing.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { LagEntry } from './lag-log.js';
import type { RunningQuery } from './running-queries.js';
import type { ServerReading } from './server-reading.js';

const SLOW_REQUEST_MS = 1000;
const SAMPLE_EVERY_MS = 10_000;

/** A reading at or past any of these is worth a line. */
const EVENT_LOOP_STRAIN_MS = 500;
const DATABASE_QUEUE_STRAIN = 5;
const CPU_HELD_BACK_STRAIN_MS = 1000;
const HOST_CPU_STRAIN_PERCENT = 50;

export type LagWatchOptions = {
  write: (entry: LagEntry) => void;
  read: () => Promise<ServerReading>;
  runningQueries: () => Promise<RunningQuery[]>;
  slowRequestMs?: number;
  /** Null: only when `sample` is called (tests). */
  sampleEveryMs?: number | null;
};

export type LagWatch = { sample(): Promise<void> };

/** Why a reading counts as strain; empty when the server is calm. */
export function strainReasons(reading: ServerReading): string[] {
  const reasons: string[] = [];
  if (reading.eventLoopMs >= EVENT_LOOP_STRAIN_MS) reasons.push('event_loop');
  if (reading.poolWaiting >= DATABASE_QUEUE_STRAIN) reasons.push('database_queue');
  if ((reading.cpuHeldBackMs ?? 0) >= CPU_HELD_BACK_STRAIN_MS) reasons.push('cpu_limit');
  if ((reading.hostCpuPressure ?? 0) >= HOST_CPU_STRAIN_PERCENT) reasons.push('host_cpu');
  return reasons;
}

/** The path as it is logged: never its query, which can hold a search or a token. */
function pathOf(request: FastifyRequest): string {
  return request.url.split('?', 1)[0] ?? request.url;
}

/** Call before the routes are registered: hooks only reach routes registered after them. */
export function watchForLag(app: FastifyInstance, options: LagWatchOptions): LagWatch {
  const slowRequestMs = options.slowRequestMs ?? SLOW_REQUEST_MS;
  const sampleEveryMs =
    options.sampleEveryMs === undefined ? SAMPLE_EVERY_MS : options.sampleEveryMs;
  const startedAt = new Map<FastifyRequest, number>();

  /** Takes the request off the running ones and answers how long it ran; null when already off. */
  function finish(request: FastifyRequest): number | null {
    const start = startedAt.get(request);
    if (start === undefined) return null;
    startedAt.delete(request);
    return Math.round(performance.now() - start);
  }

  function writeRequest(
    kind: 'slow_request' | 'abandoned_request',
    request: FastifyRequest,
    ms: number,
    status: number | null,
  ): void {
    options.write({
      kind,
      method: request.method,
      route: request.routeOptions.url ?? null,
      path: pathOf(request),
      status,
      ms,
      userId: request.actor?.userId ?? null,
      alsoRunning: startedAt.size,
    });
  }

  app.addHook('onRequest', async (request, reply) => {
    // A WebSocket (/live) stays open for hours by design.
    if (request.headers.upgrade !== undefined) return;
    startedAt.set(request, performance.now());
    reply.raw.once('close', () => {
      if (reply.raw.writableFinished) return;
      const ms = finish(request);
      if (ms !== null && ms >= slowRequestMs) writeRequest('abandoned_request', request, ms, null);
    });
  });

  app.addHook('onResponse', async (request, reply) => {
    const ms = finish(request);
    if (ms !== null && ms >= slowRequestMs) {
      writeRequest('slow_request', request, ms, reply.statusCode);
    }
  });

  function requestsRunningLong() {
    const now = performance.now();
    return [...startedAt]
      .map(([request, start]) => ({
        method: request.method,
        path: pathOf(request),
        ms: Math.round(now - start),
      }))
      .filter(({ ms }) => ms >= slowRequestMs)
      .slice(0, 10);
  }

  async function takeSample(): Promise<void> {
    const reading = await options.read();
    const requestsRunning = requestsRunningLong();
    const reasons = strainReasons(reading);
    if (requestsRunning.length > 0) reasons.push('slow_request');
    if (reasons.length === 0) return;
    const queries = await options.runningQueries().catch(() => []);
    options.write({ kind: 'server_strain', reasons, ...reading, requestsRunning, queries });
  }

  let isSampling = false;
  async function sample(): Promise<void> {
    // A strained database can hold a sample longer than the pause between two.
    if (isSampling) return;
    isSampling = true;
    try {
      await takeSample();
    } catch {
      // A reading that fails is a missing line in a diagnostic log, nothing more.
    } finally {
      isSampling = false;
    }
  }

  if (sampleEveryMs !== null) {
    const timer = setInterval(() => void sample(), sampleEveryMs);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }
  return { sample };
}
