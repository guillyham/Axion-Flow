// The questions program's process (questions-app.ts):
//
//   pnpm --filter @rr/api start:questions
//
// Reads the same environment as the API, plus RR_MODELS_DIR for the search model. The model loads
// right after start, so the first person to ask does not wait for it.
import { pathToFileURL } from 'node:url';
import { createDb, SERVICE_IDLE_TIMEOUT_MS } from '@rr/db';
import { loadConfig } from '@rr/shared';
import { listenUntilStopped } from '../http/listen.js';
import { createLocalEmbedder } from '../search/embedding.js';
import { createQuestionDb } from './question-db.js';
import { buildQuestionsApp } from './questions-app.js';

/** Who is asking and the health check: small reads, apart from the questions' own searches. */
const LIGHT_CONNECTIONS = 2;

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createDb(config.databaseUrl, {
    maxConnections: LIGHT_CONNECTIONS,
    idleTimeoutMs: SERVICE_IDLE_TIMEOUT_MS,
  });
  const questionDb = createQuestionDb(config.databaseUrl);
  const embedder = createLocalEmbedder();
  const app = await buildQuestionsApp({ db, questionDb, config, embedder });
  await listenUntilStopped(app, {
    port: config.port,
    onClosed: async () => {
      await embedder.close?.();
      await Promise.all([db.$client.end(), questionDb.$client.end()]);
    },
  });
  // Without the model, questions and searches go on by words alone.
  embedder
    .embed(['aquecimento'], 'query')
    .then(() => app.log.info('the search model is loaded'))
    .catch((error: unknown) => app.log.error({ err: error }, 'the search model did not load'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`questions failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
