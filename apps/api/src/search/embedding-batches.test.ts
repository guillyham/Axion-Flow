// The model's working memory grows with passages × the longest passage of a call, and ONNX Runtime
// keeps the largest it ever needed: 16 full passages took the worker to 1 GB (2026-12-09).
import { expect, test } from 'vitest';
import {
  embeddingBatches,
  MAX_PADDED_WORDS,
  MAX_PASSAGES_PER_CALL,
  embedInSmallCalls,
} from './embedding-batches.js';

const words = (count: number) => Array.from({ length: count }, () => 'palavra').join(' ');
const asIs = (text: string) => text;

test('full passages of 220 words go to the model four at a time', () => {
  const texts = Array.from({ length: 10 }, () => words(220));

  const batches = embeddingBatches(texts, asIs);

  expect(batches.map((batch) => batch.length)).toEqual([4, 4, 2]);
});

test('short comments go sixteen at a time', () => {
  const texts = Array.from({ length: 40 }, () => words(30));

  expect(embeddingBatches(texts, asIs).map((batch) => batch.length)).toEqual([16, 16, 8]);
});

test('no call pads past the word budget, and every text is in exactly one call, in order', () => {
  const texts = [5, 12, 40, 41, 90, 150, 200, 219, 220, 220].flatMap((count) =>
    Array.from({ length: 3 }, () => words(count)),
  );

  const batches = embeddingBatches(texts, asIs);

  expect(batches.flat()).toEqual(texts);
  for (const batch of batches) {
    const longest = Math.max(...batch.map((text) => text.split(' ').length));
    expect(batch.length).toBeLessThanOrEqual(MAX_PASSAGES_PER_CALL);
    expect(batch.length * longest).toBeLessThanOrEqual(MAX_PADDED_WORDS);
  }
});

test('a text longer than the budget still goes, alone', () => {
  expect(embeddingBatches([words(2000), words(3)], asIs).map((batch) => batch.length)).toEqual([
    1, 1,
  ]);
});

describe('embedInSmallCalls', () => {
  test('gives each text its own vector, whatever order the model read them in', async () => {
    const calls: string[][] = [];
    const embedder = {
      model: { name: 'test', revision: '1', prefix: false },
      embed: async (texts: string[]) => {
        calls.push(texts);
        return texts.map((text) => [text.length]);
      },
    };
    const vectors = await embedInSmallCalls(embedder, ['quatro palavras', 'um', 'dois e', 'x'], 2);
    expect(vectors).toEqual([[15], [2], [6], [1]]);
    expect(calls).toEqual([
      ['x', 'um'],
      ['dois e', 'quatro palavras'],
    ]);
  });

  test('lets other work of the process run between two calls', async () => {
    const order: string[] = [];
    const embedder = {
      model: { name: 'test', revision: '1', prefix: false },
      embed: async (texts: string[]) => {
        order.push('call');
        return texts.map(() => [1]);
      },
    };
    setImmediate(() => order.push('other work'));
    await embedInSmallCalls(embedder, ['a', 'b', 'c'], 1);
    expect(order.indexOf('other work')).toBeLessThan(order.lastIndexOf('call'));
  });
});
