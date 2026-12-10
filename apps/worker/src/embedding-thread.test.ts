// The embedding thread keeps inference off the worker's event loop (production, 2026-12-09: the
// model on the main thread starved the dispatcher, webhooks and new database connections).
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fakeEmbedder } from '@rr/api/src/search/fake-embedder.js';
import { afterEach, expect, test } from 'vitest';
import { createThreadEmbedder } from './embedding-thread.js';

const BUSY_EMBEDDER = { module: './test/busy-embedder.js', factory: 'createBusyEmbedder' };
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

test('inference that holds its thread for 400 ms leaves the event loop free', async () => {
  const embedder = createThreadEmbedder({
    ...BUSY_EMBEDDER,
    options: { busyMs: 400 },
    model: fakeEmbedder().model,
  });
  close = () => embedder.close!();
  await embedder.embed(['aquecimento'], 'passage');

  const lag = monitorEventLoopDelay({ resolution: 5 });
  lag.enable();
  for (let round = 0; round < 3; round++)
    await embedder.embed(['nota fiscal', 'prefeitura recusou'], 'passage');
  lag.disable();

  expect(lag.max / 1e6).toBeLessThan(100);
});

test('vectors come back in the order of the texts, as the model on this thread gives them', async () => {
  const embedder = createThreadEmbedder({
    ...BUSY_EMBEDDER,
    options: { busyMs: 0 },
    model: fakeEmbedder().model,
  });
  close = () => embedder.close!();
  const texts = ['enviar boleto ao cliente', 'revisar contrato', 'conferir estoque'];

  const vectors = await embedder.embed(texts, 'passage');

  expect(vectors).toEqual(await fakeEmbedder().embed(texts, 'passage'));
});

test('calls made at the same time each get their own answer', async () => {
  const embedder = createThreadEmbedder({
    ...BUSY_EMBEDDER,
    options: { busyMs: 20 },
    model: fakeEmbedder().model,
  });
  close = () => embedder.close!();

  const [first, second] = await Promise.all([
    embedder.embed(['primeiro texto'], 'passage'),
    embedder.embed(['segundo texto', 'terceiro texto'], 'query'),
  ]);

  expect(first).toEqual(await fakeEmbedder().embed(['primeiro texto'], 'passage'));
  expect(second).toEqual(await fakeEmbedder().embed(['segundo texto', 'terceiro texto'], 'query'));
});

test("a failed inference rejects that call with the model's message; the thread answers the next one", async () => {
  const failing = createThreadEmbedder({
    module: './test/busy-embedder.js',
    factory: 'createFailingEmbedder',
    options: { message: 'modelo indisponível' },
    model: fakeEmbedder().model,
  });
  close = () => failing.close!();

  await expect(failing.embed(['texto'], 'passage')).rejects.toThrow('modelo indisponível');
  await expect(failing.embed(['texto'], 'passage')).rejects.toThrow('modelo indisponível');
});

test('a thread that dies rejects the call in flight, and the next call starts a new one', async () => {
  const embedder = createThreadEmbedder({
    module: './test/busy-embedder.js',
    factory: 'createCrashingEmbedder',
    options: { crashText: 'derruba' },
    model: fakeEmbedder().model,
  });
  close = () => embedder.close!();

  await expect(embedder.embed(['derruba'], 'passage')).rejects.toThrow(/embedding thread/i);

  expect(await embedder.embed(['texto'], 'passage')).toEqual(
    await fakeEmbedder().embed(['texto'], 'passage'),
  );
});
