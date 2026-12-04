// Public copies start empty, preserve a fresh clone's .git, and cannot follow tracked symlinks.
import { mkdir, readFile, writeFile, symlink, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { exportPublic, isPublicFile } from './export-public.js';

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
