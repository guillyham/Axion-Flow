// The command line of `pnpm time:reimport`: its refusals, and a fetch then a dry run against the
// fake Runrun.it and a throwaway database. Synthetic data only.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { seedCompany } from '../../test/helpers.js';
import { FAKE_APP_KEY, FAKE_USER_TOKEN, fakeRunrunitFetch } from '../fake-runrunit.js';
import { timeReimportCommand } from './time-reimport-cli.js';

let db: Db;
let drop: () => Promise<void>;
const cache = useTempDir('time-reimport-cli-cache');
const out = useTempDir('time-reimport-cli-out');

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  await seedCompany(db);
});

afterEach(async () => {
  await drop();
});

async function command(args: string[]) {
  const lines: string[] = [];
  const code = await timeReimportCommand(args, {
    db,
    env: {
      RUNRUNIT_APP_KEY: FAKE_APP_KEY,
      RUNRUNIT_USER_TOKEN: FAKE_USER_TOKEN,
      RR_RUNRUNIT_DIR: cache.path,
    },
    print: (line) => lines.push(line),
    fetch: fakeRunrunitFetch({ timeReport: [] }),
    pauseMs: 0,
  });
  return { code, output: lines.join('\n') };
}

it('refuses a dry run without --out', async () => {
  const { code, output } = await command(['--dry-run']);
  expect(code).toBe(1);
  expect(output).toMatch(/--out/);
});

it('refuses an --out inside the repository: the report names people', async () => {
  const { code, output } = await command(['--dry-run', `--out=${join(process.cwd(), 'reimport')}`]);
  expect(code).toBe(1);
  expect(output).toMatch(/outside the repository/);
});

it('takes exactly one step', async () => {
  expect((await command([`--out=${out.path}`])).code).toBe(1);
  const both = await command(['--fetch', '--dry-run', `--out=${out.path}`]);
  expect(both.code).toBe(1);
  expect(both.output).toMatch(/one of/);
});

it('fetches, then the dry run says where its report is', async () => {
  expect((await command(['--fetch'])).code).toBe(0);
  const { code, output } = await command(['--dry-run', `--out=${out.path}`]);
  expect(code).toBe(0);
  expect(output).toContain(join(out.path, 'report.md'));
  expect(existsSync(join(out.path, 'report.md'))).toBe(true);
});

it('takes --pause in milliseconds between Runrun.it requests, and refuses anything else', async () => {
  expect((await command(['--fetch', '--pause=1500'])).code).toBe(0);
  const wrong = await command(['--fetch', '--pause=soon']);
  expect(wrong.code).toBe(1);
  expect(wrong.output).toMatch(/--pause/);
});
