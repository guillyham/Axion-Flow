// Public copies start empty, preserve a fresh clone's .git, and cannot follow tracked symlinks.
// Lines that link to a file the copy leaves out go with it, and the copy must pass the
// formatting check its CI runs (owner, 2026-12-04: a hand edit broke a README table).
import { mkdir, readFile, writeFile, symlink, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { check } from 'prettier';
import { exportPublic, isPublicFile } from './export-public.js';
import { findUnformatted } from './public-format.js';

const temp = useTempDir('public-export');
async function source() {
  const path = join(temp.path, 'source');
  await mkdir(path);
  execFileSync('git', ['init', '--quiet', path], { windowsHide: true });
  for (const [name, text] of Object.entries({
    'README.md': 'public',
    '.env': 'private',
    '.env.example': 'template',
    '.data/cache.txt': 'private',
    '.claude/notes.md': 'private',
    'docs/handoff/internal.md': 'private',
    'docs/reports/internal.md': 'private',
    'docs/tasks/internal.md': 'private',
    'CLAUDE.md': 'optional',
    'docs/superpowers/spec.md': 'optional',
    'safe/example.json': '{"name":"Example"}',
  })) {
    const target = join(path, name);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, text);
  }
  execFileSync('git', ['-C', path, 'add', '--all'], { windowsHide: true });
  return path;
}
test('copies only public tracked files, never history or untracked content', async () => {
  const root = await source();
  await writeFile(join(root, 'untracked.txt'), 'private');
  const target = join(temp.path, 'public');
  await mkdir(join(target, '.git'), { recursive: true });
  await writeFile(join(target, '.git', 'config'), 'preserved');
  const result = await exportPublic(root, target);
  expect(result.files).toEqual([
    '.env.example',
    'CLAUDE.md',
    'README.md',
    'docs/superpowers/spec.md',
    'safe/example.json',
  ]);
  expect(await readFile(join(target, '.git', 'config'), 'utf8')).toBe('preserved');
  expect(await readdir(target)).not.toContain('.env');
});
test('owner can drop AI notes and an occupied destination is refused before any copying', async () => {
  const root = await source();
  const target = join(temp.path, 'public');
  const result = await exportPublic(root, target, { dropAiNotes: true });
  expect(result.files).not.toContain('CLAUDE.md');
  expect(result.files).not.toContain('docs/superpowers/spec.md');
  await expect(exportPublic(root, target)).rejects.toThrow(/empty/i);
});
test('refuses source overlap and tracked symlinks instead of exporting their external contents', async () => {
  const root = await source();
  await expect(exportPublic(root, join(root, 'public'))).rejects.toThrow(/overlap/i);
  const outside = join(temp.path, 'private');
  await mkdir(outside);
  // Directory junctions do not require Windows symlink privileges. Git cannot safely export either.
  await symlink(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  execFileSync(
    'git',
    [
      '-C',
      root,
      'update-index',
      '--add',
      '--cacheinfo',
      '120000,e69de29bb2d1d6434b8b29ae775ad8c2e48c5391,linked',
    ],
    { windowsHide: true },
  );
  await expect(exportPublic(root, join(temp.path, 'public'))).rejects.toThrow(/symlink/i);
});

test('refuses an ancestor junction that would disguise an excluded private directory', async () => {
  const root = await source();
  await symlink(
    join(root, '.data'),
    join(root, 'public-alias'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const entry = execFileSync('git', ['-C', root, 'ls-files', '--stage', '.data/cache.txt'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const hash = entry.split(' ')[1]!;
  execFileSync(
    'git',
    ['-C', root, 'update-index', '--add', '--cacheinfo', `100644,${hash},public-alias/cache.txt`],
    { windowsHide: true },
  );
  await expect(exportPublic(root, join(temp.path, 'public'))).rejects.toThrow(/symlink/i);
});
test('leaves out the Runrun.it similarity audit and its screenshots, keeping other design docs', () => {
  expect(isPublicFile('docs/design/2026-12-04-runrunit-similarity-audit.md')).toBe(false);
  expect(
    isPublicFile('docs/design/2026-12-04-runrunit-similarity-audit/new-task-runrunit.png'),
  ).toBe(false);
  expect(isPublicFile('docs/design/2026-11-29-runrunit-equipes.png')).toBe(false);
  expect(isPublicFile('docs/design/2026-11-29-prototype-audit.md')).toBe(true);
});

/** Adds `files` to the `source()` repository, tracked. */
async function addTracked(root: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    const target = join(root, name);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, text);
  }
  execFileSync('git', ['-C', root, 'add', '--all'], { windowsHide: true });
}

const DOCS_README = [
  '# Example',
  '',
  'Please read the guide first.',
  'Our full working rules are in [`CLAUDE.md`](CLAUDE.md).',
  'The rules you are most likely to run into:',
  '',
  '| Read this                        | For          |',
  '| -------------------------------- | ------------ |',
  '| [Features](docs/features.md)     | each feature |',
  '| [Design](docs/superpowers/spec.md) | the design and its reasons |',
  '',
  '```md',
  'A code sample keeps its [link](CLAUDE.md).',
  '```',
  '',
].join('\n');

test('without the AI notes, a line that links to them goes too and its table is realigned', async () => {
  const root = await source();
  await addTracked(root, { 'README.md': DOCS_README, 'docs/features.md': '# Features\n' });

  const result = await exportPublic(root, join(temp.path, 'public'), { dropAiNotes: true });

  const readme = await readFile(join(result.target, 'README.md'), 'utf8');
  expect(readme).not.toContain('Our full working rules');
  expect(readme).not.toContain('docs/superpowers');
  expect(readme).toContain('The rules you are most likely to run into:');
  expect(readme).toContain('A code sample keeps its [link](CLAUDE.md).');
  expect(await check(readme, { filepath: 'README.md' })).toBe(true);
  expect(result.droppedLines.map((dropped) => [dropped.file, dropped.line])).toEqual([
    ['README.md', 4],
    ['README.md', 10],
  ]);
});

test('with the AI notes kept, their links stay as written', async () => {
  const root = await source();
  await addTracked(root, { 'README.md': DOCS_README });

  const result = await exportPublic(root, join(temp.path, 'public'));

  expect(await readFile(join(result.target, 'README.md'), 'utf8')).toBe(DOCS_README);
  expect(result.droppedLines).toEqual([]);
});

test('the formatting check names each copied file Prettier would change', async () => {
  const root = await source();
  await addTracked(root, {
    'safe/tidy.ts': 'export const answer = 42;\n',
    'safe/untidy.ts': 'export const  answer=42\n',
  });

  const result = await exportPublic(root, join(temp.path, 'public'));

  const unformatted = await findUnformatted(result.target, result.files);
  expect(unformatted).toContain('safe/untidy.ts');
  expect(unformatted).not.toContain('safe/tidy.ts');
});
