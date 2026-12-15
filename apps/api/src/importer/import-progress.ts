// How far the Runrun.it import has got, per entity (spec §10: resumable, progress per resource
// and page). Kept in `<dir>/progress.json` next to the response cache.
//
// An entity pass is `running` from its first page until its last one is imported, and its
// cursor moves after every page that committed. A run that stops (a 429, Ctrl+C, a crash) leaves
// the pass `running`, and the next run continues from the cursor. A pass that finished is `done`;
// the next run starts that entity over, which changes nothing unless Runrun.it changed.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Where a pass continues: the next page of a list, or the tasks below a Runrun.it task id. */
export type Cursor = { page: number } | { belowTaskId: number | null };

export type EntityProgress = {
  status: 'running' | 'done';
  /** When this pass started: with `--refresh`, answers fetched since then are reused. */
  startedAt: string;
  cursor: Cursor;
};

export type ProgressStore = {
  get(entity: string): EntityProgress | undefined;
  set(entity: string, progress: EntityProgress): Promise<void>;
};

/** Progress that is forgotten when the run ends, for a dry run. */
export function progressInMemory(): ProgressStore {
  const entities = new Map<string, EntityProgress>();
  return {
    get: (entity) => entities.get(entity),
    async set(entity, progress) {
      entities.set(entity, progress);
    },
  };
}

/** The progress file of `dir`, read once; every `set` writes it again, whole. */
export async function openProgressFile(dir: string): Promise<ProgressStore> {
  const file = join(dir, 'progress.json');
  const entities: Record<string, EntityProgress> = existsSync(file)
    ? JSON.parse(await readFile(file, 'utf8'))
    : {};

  return {
    get: (entity) => entities[entity],
    async set(entity, progress) {
      entities[entity] = progress;
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(entities, null, 2));
      await rename(`${file}.tmp`, file);
    },
  };
}
