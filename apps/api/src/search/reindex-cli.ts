// Explicit operator command; no task text, credentials or model inputs appear in progress logs.
import { createDb } from '@rr/db';
import { createLocalEmbedder } from './embedding.js';
import { searchDatabase } from './index-store.js';
import { reindex } from './reindex.js';
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const batchArg = process.argv.find((arg) => arg.startsWith('--batch-size='));
const batchSize = Number(batchArg?.slice('--batch-size='.length) ?? 64);
if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 256)
  throw new Error('batch-size must be an integer from 1 to 256');
const db = createDb(url),
  embedder = createLocalEmbedder();
try {
  await reindex(searchDatabase(db), embedder, {
    restart: process.argv.includes('--restart'),
    batchSize,
    onProgress: console.log,
  });
} finally {
  await embedder.close?.();
  await db.$client.end();
}
