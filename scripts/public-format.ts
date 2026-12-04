// The public copy runs the same `prettier --check .` in its CI as this repository, so the export
// formats the files it changed and names any copied file Prettier would still change, before
// anything is published (owner, 2026-12-04: a README table edited by hand failed that CI).
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { check, format, getFileInfo, resolveConfig } from 'prettier';

/** Prettier's options for `path` in the copy, or null when Prettier ignores or cannot read it. */
async function prettierOptionsFor(target: string, path: string) {
  const info = await getFileInfo(path, { ignorePath: resolve(target, '.prettierignore') });
  if (info.ignored || info.inferredParser === null) return null;
  return { ...(await resolveConfig(path)), filepath: path };
}

/** Rewrites each of `files` (paths in the copy) as Prettier formats it. */
export async function formatFiles(target: string, files: readonly string[]): Promise<void> {
  for (const file of files) {
    const path = resolve(target, file);
    const options = await prettierOptionsFor(target, path);
    if (options === null) continue;
    await writeFile(path, await format(await readFile(path, 'utf8'), options));
  }
}

/** The copied files Prettier would change, in the order given. */
export async function findUnformatted(target: string, files: readonly string[]): Promise<string[]> {
  const unformatted: string[] = [];
  for (const file of files) {
    const path = resolve(target, file);
    const options = await prettierOptionsFor(target, path);
    if (options === null) continue;
    if (!(await check(await readFile(path, 'utf8'), options))) unformatted.push(file);
  }
  return unformatted;
}
