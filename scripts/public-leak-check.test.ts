// The public copy must not leak secrets, local paths, tunnel hosts, real phone numbers or the
// private company terms (private/public-export-leak-terms.txt). The first test exports this
// repository for real and scans the copy; the others show each rule on synthetic examples, built
// at run time so this file holds no secret-shaped text of its own.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { exportPublic, isPublicFile } from './export-public.js';
import {
  findLeaks,
  parsePrivateTerms,
  PRIVATE_TERMS_FILE,
  readPrivateTerms,
} from './public-leak-check.js';

const temp = useTempDir('public-leak');
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

async function rulesFound(files: Record<string, string>, privateTermsText = '') {
  const folder = join(temp.path, 'sample');
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), text);
  }
  const leaks = await findLeaks(folder, Object.keys(files), parsePrivateTerms(privateTermsText));
  return leaks.map((leak) => `${leak.file}:${leak.line} ${leak.rule}`);
}

test('the public copy of this repository leaks no secret, local path or private company term', async () => {
  const { target, files } = await exportPublic(repositoryRoot, join(temp.path, 'public'));
  const privateTerms = await readPrivateTerms(repositoryRoot);

  const leaks = await findLeaks(target, files, privateTerms);

  expect(leaks).toEqual([]);
}, 120_000);

test('the private term list itself is never exported', () => {
  expect(isPublicFile(PRIVATE_TERMS_FILE)).toBe(false);
  expect(isPublicFile('private/anything-else.md')).toBe(false);
});

test('each kind of secret is a finding, reported by rule and never by value', async () => {
  const secrets = [
    `-----BEGIN ${'RSA PRIVATE'} KEY-----`,
    `${'gh'}p_${'a'.repeat(36)}`,
    `${'xox'}b-${'1'.repeat(12)}`,
    `${'AKIA'}${'B'.repeat(16)}`,
    `${'sk'}-ant-${'c'.repeat(40)}`,
    `${'AIza'}${'d'.repeat(35)}`,
    `${'hf'}_${'e'.repeat(34)}`,
  ];

  const found = await rulesFound({ 'config.ts': secrets.join('\n') });

  expect(found).toEqual([
    'config.ts:1 private key',
    'config.ts:2 GitHub token',
    'config.ts:3 Slack token',
    'config.ts:4 AWS access key',
    'config.ts:5 model provider key',
    'config.ts:6 Google API key',
    'config.ts:7 Hugging Face token',
  ]);
});

test('placeholder passwords and fictional phones pass; a real-looking password or phone does not', async () => {
  const text = [
    'postgresql://user:password@host:5432/rr',
    'postgresql://rr:${password}@postgres:5432/rr',
    "phoneNumber: '(11) 98765-4321'",
    `postgresql://rr:${'Xk2'}pQ9@db:5432/rr`,
    `phoneNumber: '(21) 9${'1234'}-5678'`,
  ].join('\n');

  expect(await rulesFound({ 'docs.md': text })).toEqual([
    'docs.md:4 password in a connection string',
    'docs.md:5 phone number',
  ]);
});

test('local user folders and tunnel hosts are findings', async () => {
  const text = [
    `see ${'C:'}\\Users\\someone\\project`,
    `open https://demo.${'fwt'}.app.br/board`,
    `cd '/${'home'}/someone/project'`,
    'GET /users/:id stays fine',
  ].join('\n');

  expect(await rulesFound({ 'notes.md': text })).toEqual([
    'notes.md:1 local user folder',
    'notes.md:2 tunnel host',
    'notes.md:3 local user folder',
  ]);
});

test('private terms match without case or accents and as whole words; an allow line accepts one file', async () => {
  const terms = [
    '# a comment',
    'fulano exemplar',
    'zorbix',
    'allow\tREADME.md\tzorbix\tanother branch fixes it',
  ].join('\n');

  const found = await rulesFound(
    {
      'a.ts': "const owner = 'O FULANO   Exemplár';",
      'b.ts': 'const words = "organizorbixes";',
      'README.md': 'Pergunte pelo Zorbix.',
      'c.md': 'Pergunte pelo Zorbix.',
    },
    terms,
  );

  expect(found).toEqual(['a.ts:1 private term (list line 2)', 'c.md:1 private term (list line 3)']);
});

test('env files and private folders in a copy are findings', async () => {
  const found = await rulesFound({
    '.env': 'PORT=3000',
    '.env.example': 'PORT=3000',
    '.data/cache.json': '{}',
    'private/notes.md': 'x',
  });

  expect(found).toEqual([
    '.env:0 env file',
    '.data/cache.json:0 private folder',
    'private/notes.md:0 private folder',
  ]);
});
