// Opt-in end-to-end retrieval quality: real local embeddings, pgvector and the text-only baseline.
import { createVectorTestDb } from '@rr/db/vector-testing';
import { boards, boardStages, tasks } from '@rr/db';
import { newId, parseSearchQuery } from '@rr/shared';
import { expect, test } from 'vitest';
import { writeBenchmarkReport } from '../test/benchmark-report.js';
import { seedCompany, actorFor } from '../test/helpers.js';
import { documents, queries } from '../test/portuguese-search-fixture.js';
import { createLocalEmbedder } from './embedding.js';
import { createHybridSignal } from './hybrid-signal.js';
import { createMeaningSource } from './meaning-signal.js';
import { createFullTextSignal } from './full-text-signal.js';
import { reindex } from './reindex.js';
import type { SearchDatabase } from './index-store.js';
test.skipIf(process.env.RR_TEST_REAL_MODEL !== 'true')(
  'Portuguese paraphrases improve over text-only retrieval without changing the API contract',
  async () => {
    const own = await createVectorTestDb(),
      pg = own.pg,
      embedder = createLocalEmbedder();
    try {
      const { admin } = await seedCompany(own.db),
        boardId = newId(),
        stageId = newId();
      await own.db
        .insert(boards)
        .values({ id: boardId, companyId: admin.companyId, name: 'Relevance' });
      await own.db.insert(boardStages).values({
        id: stageId,
        companyId: admin.companyId,
        boardId,
        name: 'Backlog',
        position: 'a0',
      });
      for (const [index, description] of documents.entries())
        await own.db.insert(tasks).values({
          companyId: admin.companyId,
          boardId,
          stageId,
          number: index + 1,
          position: String(index).padStart(3, '0'),
          title: `Exemplo ${index + 1}`,
          description,
        });
      const store: SearchDatabase = {
        query: async (text, values) => pg.query(text, values),
        transaction: (run) =>
          pg.transaction((tx) => run({ query: async (text, values) => tx.query(text, values) })),
      };
      await reindex(store, embedder);
      const actor = actorFor(admin),
        text = createFullTextSignal(own.db),
        hybrid = createHybridSignal(own.db, createMeaningSource(own.db, embedder));
      const results = [];
      for (const [index, query] of queries.entries()) {
        const terms = parseSearchQuery(query);
        const before = await text.search(actor, terms, { limit: 20 }),
          after = await hybrid.search(actor, terms, { limit: 20 });
        results.push({
          query,
          expected: index + 1,
          textRank: before.items.findIndex((row) => row.number === index + 1) + 1,
          hybridRank: after.items.findIndex((row) => row.number === index + 1) + 1,
        });
      }
      const textTop1 = results.filter((row) => row.textRank === 1).length,
        hybridTop1 = results.filter((row) => row.hybridRank === 1).length;
      await writeBenchmarkReport(
        new URL('../../../../docs/reports/step-7-retrieval-relevance.json', import.meta.url),
        { model: embedder.model, textTop1, hybridTop1, results },
      );
      expect(hybridTop1).toBeGreaterThan(textTop1);
      expect(
        results.filter((row) => row.hybridRank > 0 && row.hybridRank <= 5).length,
      ).toBeGreaterThanOrEqual(8);
    } finally {
      await embedder.close?.();
      await own.close();
    }
  },
  120_000,
);
