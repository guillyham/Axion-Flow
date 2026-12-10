// Opt-in (RR_TEST_REAL_MODEL=true, with the pinned model in RR_MODELS_DIR): the real model on the
// embedding thread gives the same vectors as on the caller's thread, and the caller's event loop
// keeps turning while it runs.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createLocalEmbedder, E5_MODEL } from '@rr/api/src/search/embedding.js';
import { expect, test } from 'vitest';
import { createLocalThreadEmbedder } from './embedding-thread.js';

const PASSAGES = Array.from(
  { length: 8 },
  (_, index) =>
    `passage ${index}: enviar a nota fiscal de serviço à prefeitura, conferir o boleto vencido do fornecedor e revisar o contrato com o cliente antes da reunião de aprovação do orçamento`,
);

test.skipIf(process.env.RR_TEST_REAL_MODEL !== 'true')(
  'the local model on its thread matches it on the main thread and leaves the event loop free',
  async () => {
    const onThread = createLocalThreadEmbedder(E5_MODEL);
    const inline = createLocalEmbedder();
    try {
      await onThread.embed(['aquecimento'], 'passage');
      const lag = monitorEventLoopDelay({ resolution: 5 });
      lag.enable();
      const threaded = await onThread.embed(PASSAGES, 'passage');
      lag.disable();
      const direct = await inline.embed(PASSAGES, 'passage');

      threaded.forEach((vector, index) =>
        vector.forEach((value, at) => expect(value).toBeCloseTo(direct[index]![at]!, 5)),
      );
      expect(lag.max / 1e6).toBeLessThan(200);
    } finally {
      await onThread.close();
      await inline.close?.();
    }
  },
  300_000,
);
