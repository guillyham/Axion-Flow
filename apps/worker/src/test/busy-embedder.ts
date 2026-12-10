// Stand-ins for the local model in tests, loaded on the embedding thread by module name
// (embedding-thread.ts). The real model holds the thread it runs on for the whole of a batch
// (about 2 s for 16 passages on one core, measured 2026-12-09); `createBusyEmbedder` does the same
// with a busy wait, so tests can show what that costs without loading the model.
import { fakeEmbedder } from '@rr/api/src/search/fake-embedder.js';
import type { Embedder } from '@rr/api/src/search/embedding.js';

/** The fake embedder's vectors, after holding the thread for `busyMs` per call. */
export function createBusyEmbedder(options: { busyMs: number }): Embedder {
  const fake = fakeEmbedder();
  return {
    model: fake.model,
    async embed(texts, kind) {
      const until = performance.now() + options.busyMs;
      while (performance.now() < until) {
        // Holds the thread, as inference does.
      }
      return fake.embed(texts, kind);
    },
  };
}

/** Fails every call, with this message. */
export function createFailingEmbedder(options: { message: string }): Embedder {
  return {
    model: fakeEmbedder().model,
    async embed() {
      throw new Error(options.message);
    },
  };
}

/** The fake embedder, except that a call with `crashText` among its texts ends the thread. */
export function createCrashingEmbedder(options: { crashText: string }): Embedder {
  const fake = fakeEmbedder();
  return {
    model: fake.model,
    async embed(texts, kind) {
      // On a worker thread, process.exit ends that thread only, as a native crash in it would.
      if (texts.includes(options.crashText)) process.exit(1);
      return fake.embed(texts, kind);
    },
  };
}
