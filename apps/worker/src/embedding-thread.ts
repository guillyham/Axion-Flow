// Runs the search model on a worker thread of its own, so inference never holds the worker's
// event loop.
//
// Why: Transformers.js runs the model on the thread that calls it, for the whole of a batch (about
// 2 s for 16 passages on one core). In production (2026-12-09) that starved everything else in
// the worker: the outbox dispatched one import event every few seconds, live events waited, and
// new database connections timed out mid-handshake ("Connection terminated due to connection
// timeout") because each round trip waited for the next gap between batches.
//
// The thread loads the model once and answers calls one at a time. If it dies, the calls in flight
// fail (the search loop retries them later) and the next call starts a new thread.
import { Worker } from 'node:worker_threads';
import type { Embedder, EmbeddingModel } from '@rr/api/src/search/embedding.js';

export type ThreadEmbedderOptions = {
  /** The module that makes the embedder: a specifier resolved from this file. */
  module: string;
  /** The function of that module that takes `options` and returns the embedder. */
  factory: string;
  /** Passed to `factory` on the thread; must survive structured cloning. */
  options?: unknown;
  /** The model the thread runs, for index versions: the thread's embedder is not reachable here. */
  model: EmbeddingModel;
};

type Pending = { resolve(vectors: number[][]): void; reject(error: Error): void };
type Answer = { id: number; vectors?: number[][]; error?: string };

/** How long `close` waits for the model to be released before stopping the thread anyway. */
const CLOSE_GRACE_MS = 5000;

/** The local model on its own thread: createLocalEmbedder, called there. */
export function createLocalThreadEmbedder(model: EmbeddingModel): Embedder & {
  close(): Promise<void>;
} {
  return createThreadEmbedder({
    module: '@rr/api/src/search/embedding.js',
    factory: 'createLocalEmbedder',
    options: { model },
    model,
  });
}

export function createThreadEmbedder(options: ThreadEmbedderOptions): Embedder & {
  close(): Promise<void>;
} {
  let thread: Worker | null = null;
  const pending = new Map<number, Pending>();
  let nextId = 1;

  const failPending = (error: Error) => {
    for (const call of pending.values()) call.reject(error);
    pending.clear();
  };

  const start = (): Worker => {
    const started = new Worker(new URL('./embedding-thread-entry.mjs', import.meta.url), {
      workerData: {
        module: options.module,
        factory: options.factory,
        options: options.options,
        parentURL: import.meta.url,
      },
    });
    started.on('message', ({ id, vectors, error }: Answer) => {
      const call = pending.get(id);
      if (!call) return;
      pending.delete(id);
      if (error !== undefined) call.reject(new Error(error));
      else call.resolve(vectors!);
    });
    started.on('error', (error) => {
      failPending(new Error(`The embedding thread failed: ${error.message}`));
    });
    started.on('exit', (code) => {
      if (thread === started) thread = null;
      failPending(new Error(`The embedding thread stopped (exit code ${code})`));
    });
    return started;
  };

  return {
    model: options.model,
    embed(texts, kind) {
      if (texts.length === 0) return Promise.resolve([]);
      thread ??= start();
      const id = nextId++;
      const answer = new Promise<number[][]>((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      thread.postMessage({ id, texts, kind });
      return answer;
    },
    async close() {
      const closing = thread;
      if (!closing) return;
      thread = null;
      const exited = new Promise<void>((resolve) => closing.once('exit', () => resolve()));
      closing.postMessage({ close: true });
      const timer = setTimeout(() => void closing.terminate(), CLOSE_GRACE_MS);
      await exited;
      clearTimeout(timer);
    },
  };
}
