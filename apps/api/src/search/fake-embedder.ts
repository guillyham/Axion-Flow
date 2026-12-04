// Deterministic fixture only. Never selected by application configuration or production startup.
import { createHash } from 'node:crypto';
import { foldForSearch } from '@rr/shared';
import type { Embedder } from './embedding.js';
export function fakeEmbedder(): Embedder {
  return {
    model: { name: 'test/fake', revision: 'v1', prefix: false },
    async embed(texts) {
      return texts.map((text) => {
        const values = Array<number>(384).fill(0);
        for (const word of foldForSearch(text)
          .split(/[^a-z0-9]+/)
          .filter(Boolean))
          values[createHash('sha256').update(word).digest().readUInt16BE(0) % 384]! += 1;
        const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
        if (!norm) values[0] = 1;
        return norm ? values.map((value) => value / norm) : values;
      });
    },
  };
}
