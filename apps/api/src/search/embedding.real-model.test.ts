// Explicit opt-in: RR_TEST_REAL_MODEL=true. Other tests never download a model.
import { expect, test, vi } from 'vitest';
import type { Db } from '@rr/db';
import { createLocalEmbedder } from './embedding.js';
import { createMeaningSource } from './meaning-signal.js';
test.skipIf(process.env.RR_TEST_REAL_MODEL !== 'true')(
  'pinned local E5 produces normalized Portuguese embeddings without an image runtime',
  async () => {
    const embedder = createLocalEmbedder();
    try {
      const rows = await embedder.embed(
        ['Entrar com identidade corporativa', 'Fazer login por SSO', 'Emitir nota fiscal'],
        'passage',
      );
      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(row).toHaveLength(384);
        expect(row.reduce((sum, value) => sum + value * value, 0)).toBeCloseTo(1, 4);
      }
      const fetchGuard = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('Inference attempted network I/O'));
      try {
        expect((await embedder.embed(['Pesquisa local em português'], 'query'))[0]).toHaveLength(
          384,
        );
        expect(fetchGuard).not.toHaveBeenCalled();
      } finally {
        fetchGuard.mockRestore();
      }
      const cosine = (a: number[], b: number[]) =>
        a.reduce((sum, value, index) => sum + value * b[index]!, 0);
      expect(cosine(rows[0]!, rows[1]!)).toBeGreaterThan(cosine(rows[0]!, rows[2]!));
    } finally {
      await embedder.close?.();
    }
  },
  120_000,
);

test.skipIf(process.env.RR_TEST_REAL_MODEL !== 'true')(
  'the pinned model finds the reason sentence closest to a "por que" question',
  async () => {
    const embedder = createLocalEmbedder();
    try {
      // Sentence closeness never reads the database.
      const meaning = createMeaningSource(null as unknown as Db, embedder);
      const sentences = [
        'A nota rejeitada aparece no portal da prefeitura.',
        'A nota era rejeitada porque o código do município estava errado.',
        'O envio em lote das notas foi ajustado.',
      ];
      const values = await meaning.closeness('por que a nota era rejeitada?', sentences);
      const closest = values.indexOf(Math.max(...values));
      expect(sentences[closest]).toContain('porque o código do município');
    } finally {
      await embedder.close?.();
    }
  },
);
