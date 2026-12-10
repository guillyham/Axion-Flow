// The embedding thread's code (embedding-thread.ts): makes the embedder named in workerData and
// answers its calls, one at a time and in the order they came.
//
// Plain JavaScript because a worker thread starts without the TypeScript loader the process was
// started with (under vitest, there is none at all); tsx loads the TypeScript module from here.
import { parentPort, workerData } from 'node:worker_threads';
import { tsImport } from 'tsx/esm/api';

const loaded = await tsImport(workerData.module, workerData.parentURL);
const embedder = loaded[workerData.factory](workerData.options);

let queue = Promise.resolve();
parentPort.on('message', (request) => {
  queue = queue.then(() => (request.close ? closeThread() : answer(request)));
});

async function answer({ id, texts, kind }) {
  try {
    const vectors = await embedder.embed(texts, kind);
    parentPort.postMessage({ id, vectors });
  } catch (error) {
    // Only the message crosses: the caller logs it as the model's own failure.
    parentPort.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
}

async function closeThread() {
  await embedder.close?.();
  parentPort.close();
}
