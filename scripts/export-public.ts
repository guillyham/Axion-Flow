// Build a history-free public working tree from tracked files; publishing stays an owner action.
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withoutLinksToLeftOut, type DroppedLine } from './public-doc-links.js';
import { findUnformatted, formatFiles } from './public-format.js';
import { findLeaks, readPrivateTerms } from './public-leak-check.js';

const PRIVATE_ROOTS = [
  '.data',
  '.claude',
  'docs/handoff',
  'docs/tasks',
  'docs/reports',
  // The private term list the leak check reads (scripts/public-leak-check.ts).
  'private',
  // The Runrun.it similarity audit folder holds Runrun.it screen crops beside ours.
  'docs/design/2026-12-04-runrunit-similarity-audit',
];
const PRIVATE_MEDIA = [
  'docs/design/2026-11-28-runrunit-new-task.png',
  'docs/design/2026-11-29-runrunit-equipes.png',
  'docs/design/2026-11-29-axion-flow-logo/directions.jpg',
  'docs/design/2026-12-04-runrunit-similarity-audit.md',
];
const inside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
};
const beneath = (file: string, path: string) => file === path || file.startsWith(`${path}/`);

export function isPublicFile(file: string, dropAiNotes = false): boolean {
  if (PRIVATE_ROOTS.some((path) => beneath(file, path)) || PRIVATE_MEDIA.includes(file))
    return false;
  if (
    file
      .split('/')
      .some(
        (part) =>
          part === '.git' ||
          part === '.claude' ||
          part === '.env' ||
          (part.startsWith('.env.') && part !== '.env.example'),
      )
  )
    return false;
  if (
    dropAiNotes &&
    (file === 'CLAUDE.md' ||
      file === 'AGENTS.md' ||
      beneath(file, 'docs/superpowers') ||
      beneath(file, '.agents') ||
      beneath(file, '.codex'))
  )
    return false;
  return true;
}

async function assertEmptyTarget(target: string) {
  try {
    const stat = await lstat(target);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error('Target must be an empty directory, not a symlink');
    const names = await readdir(target);
    if (names.some((name) => name !== '.git'))
      throw new Error('Target must be empty except for a .git directory');
    if (names.includes('.git')) {
      const git = await lstat(resolve(target, '.git'));
      if (!git.isDirectory() || git.isSymbolicLink())
        throw new Error('Target .git must be a directory');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function exportPublic(
  source: string,
  destination: string,
  options: { dropAiNotes?: boolean } = {},
) {
  const root = await realpath(source);
  const target = resolve(destination);
  // Resolve the closest existing ancestor too, so an ancestor junction cannot bypass overlap checks.
  let ancestor = target;
  for (;;) {
    try {
      ancestor = await realpath(ancestor);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(ancestor) === ancestor)
        throw error;
      ancestor = dirname(ancestor);
    }
  }
  if (inside(root, target) || inside(target, root) || inside(root, ancestor))
    throw new Error('Source and target must not overlap');
  await assertEmptyTarget(target);
  const index = execFileSync('git', ['-C', root, 'ls-files', '--stage', '-z'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const files: string[] = [];
  for (const record of index.split('\0').filter(Boolean)) {
    const tab = record.indexOf('\t');
    const [mode, , stage] = record.slice(0, tab).split(' ');
    const file = record.slice(tab + 1);
    if (!isPublicFile(file, options.dropAiNotes)) continue;
    if (mode === '120000') throw new Error(`Tracked symlink refused: ${file}`);
    if (!['100644', '100755'].includes(mode ?? '') || stage !== '0')
      throw new Error(`Unsupported or conflicted tracked entry: ${file}`);
    const sourceFile = resolve(root, file);
    let ancestorPath = sourceFile;
    while (ancestorPath !== root && inside(root, ancestorPath)) {
      if ((await lstat(ancestorPath)).isSymbolicLink())
        throw new Error(`Source symlink refused: ${file}`);
      ancestorPath = dirname(ancestorPath);
    }
    if (
      !inside(root, sourceFile) ||
      !(await lstat(sourceFile)).isFile() ||
      !inside(root, await realpath(sourceFile))
    )
      throw new Error(`Unsafe tracked path: ${file}`);
    files.push(file);
  }
  await mkdir(target, { recursive: true });
  for (const file of files) {
    const output = resolve(target, file);
    await mkdir(dirname(output), { recursive: true });
    await copyFile(resolve(root, file), output, constants.COPYFILE_EXCL);
  }
  const droppedLines = await dropLinksToLeftOut(target, files, options.dropAiNotes ?? false);
  return { target, files, droppedLines };
}

/**
 * Drops, from the copied Markdown, the lines that link to a file the copy leaves out
 * (public-doc-links.ts), and formats each file it changed: a dropped table row leaves the table's
 * columns too wide for Prettier.
 */
async function dropLinksToLeftOut(
  target: string,
  files: readonly string[],
  dropAiNotes: boolean,
): Promise<DroppedLine[]> {
  const isLeftOut = (path: string) => !isPublicFile(path, dropAiNotes);
  const dropped: DroppedLine[] = [];
  const changed: string[] = [];
  for (const file of files.filter((name) => name.endsWith('.md'))) {
    const path = resolve(target, file);
    const result = withoutLinksToLeftOut(file, await readFile(path, 'utf8'), isLeftOut);
    if (result.dropped.length === 0) continue;
    await writeFile(path, result.text);
    dropped.push(...result.dropped);
    changed.push(file);
  }
  await formatFiles(target, changed);
  return dropped;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const targets = args.filter((arg) => arg !== '--drop-ai-notes');
  if (targets.length !== 1) {
    console.error('Usage: pnpm export:public <empty-target-folder> [--drop-ai-notes]');
    process.exitCode = 1;
  } else {
    try {
      const result = await exportPublic(process.cwd(), targets[0]!, {
        dropAiNotes: args.includes('--drop-ai-notes'),
      });
      console.log(
        `Copied ${result.files.length} tracked files to ${result.target}. No history copied; no commit or push performed.`,
      );
      for (const dropped of result.droppedLines) {
        console.log(
          `Dropped ${dropped.file}:${dropped.line}, a link to a file left out: ${dropped.text}`,
        );
      }
      // The copy's CI runs `prettier --check .`; a copy that would fail it is not ready.
      const unformatted = await findUnformatted(result.target, result.files);
      for (const file of unformatted) console.error(`Not formatted: ${file}`);
      if (unformatted.length > 0) {
        console.error(
          `${unformatted.length} files fail the formatting check. Do not publish this copy.`,
        );
        process.exitCode = 1;
      }
      // The copy is the owner's to review; the leak check only points at what must not go out.
      const leaks = await findLeaks(
        result.target,
        result.files,
        await readPrivateTerms(process.cwd()),
      );
      for (const leak of leaks) console.error(`Leak: ${leak.file}:${leak.line} ${leak.rule}`);
      if (leaks.length > 0) {
        console.error(`${leaks.length} possible leaks found. Do not publish this copy.`);
        process.exitCode = 1;
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Public export failed');
      process.exitCode = 1;
    }
  }
}
