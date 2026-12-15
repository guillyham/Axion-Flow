// The local copy of every Runrun.it answer the importer has read (spec §10).
//
// Each answer is saved under `<dir>/responses/` as `{ path, fetchedAt, body }`, so a re-run, or
// a run that resumes after a stop, reads it from disk instead of asking Runrun.it again. The
// copy also keeps what our schema cannot hold yet (time worked, followers, tags…), raw, for the
// modules that will need it.
//
// `--refresh` asks Runrun.it again, but only once per entity pass: an answer fetched after
// `freshSince` (when the pass started) is reused, so a refresh that stopped halfway does not
// fetch its first half twice.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import type { RunrunitClient } from './runrunit-client.js';

type CachedAnswer = { path: string; fetchedAt: string; body: unknown };

/** Where the answer of `path` is kept: one folder per first path segment, a readable name. */
export function cacheFileFor(dir: string, path: string): string {
  const relative = path.replace(/^\/+/, '');
  const folder = relative.split(/[/?]/)[0] || 'root';
  const name = relative.replace(/[^A-Za-z0-9=_.-]+/g, '_');
  return join(dir, 'responses', folder, `${name}.json`);
}

export type CachedSource = {
  /**
   * The answer of GET `path`: from the cache when there is one (and, with `refresh`, it is not
   * older than `freshSince`), otherwise from Runrun.it, saved before it is returned.
   */
  get(path: string, freshSince: Date): Promise<unknown>;
  /** A file's bytes, always from Runrun.it: the files folder is where they are kept. */
  download(path: string): Promise<Readable>;
  /** How many answers came from Runrun.it and how many from the cache, so far. */
  readonly counts: { fetched: number; cached: number };
};

export function createCachedSource(options: {
  client: RunrunitClient;
  dir: string;
  refresh: boolean;
}): CachedSource {
  const counts = { fetched: 0, cached: 0 };

  async function readCached(file: string, freshSince: Date): Promise<CachedAnswer | null> {
    if (!existsSync(file)) return null;
    const answer = JSON.parse(await readFile(file, 'utf8')) as CachedAnswer;
    if (options.refresh && new Date(answer.fetchedAt) < freshSince) return null;
    return answer;
  }

  return {
    async get(path, freshSince) {
      const file = cacheFileFor(options.dir, path);
      const cached = await readCached(file, freshSince);
      if (cached) {
        counts.cached += 1;
        return cached.body;
      }
      const body = await options.client.get(path);
      counts.fetched += 1;
      const answer: CachedAnswer = { path, fetchedAt: new Date().toISOString(), body };
      await mkdir(dirname(file), { recursive: true });
      // Written whole and then renamed, so a run killed mid-write never leaves half a file.
      await writeFile(`${file}.tmp`, JSON.stringify(answer));
      await rename(`${file}.tmp`, file);
      return body;
    },
    async download(path) {
      const bytes = await options.client.download(path);
      counts.fetched += 1;
      return bytes;
    },
    counts,
  };
}
