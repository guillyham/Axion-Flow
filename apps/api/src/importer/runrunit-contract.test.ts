// Runrun.it API contract (CLAUDE.md "Suites to grow"): every saved response under fixtures/ must
// still match the shape the importer reads it with, so a schema change on our side that would
// reject what Runrun.it sends fails here, without calling Runrun.it. The fixtures are synthetic
// (fixtures/README.md): this also checks that they carry no address outside example domains.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { ZodType } from 'zod';
import { runrunitBoard, runrunitStage } from './boards.js';
import { runrunitClientRecord } from './clients.js';
import { runrunitDocument } from './imported-files.js';
import { runrunitComment } from './comments.js';
import { runrunitProject } from './projects.js';
import { runrunitTaskDescription } from './task-details.js';
import { runrunitTaskType } from './task-types.js';
import { runrunitTask } from './tasks.js';
import { runrunitTeam } from './teams.js';
import { runrunitUser } from './users.js';

const FIXTURES = join(import.meta.dirname, 'fixtures');

/** Which schema reads which saved response; a list response is read record by record. */
const contracts: { file: RegExp; schema: ZodType; isList: boolean }[] = [
  { file: /^runrunit\/boards\.json$/, schema: runrunitBoard, isList: true },
  { file: /^runrunit\/board_\d+_stages\.json$/, schema: runrunitStage, isList: true },
  { file: /^runrunit\/clients\.json$/, schema: runrunitClientRecord, isList: true },
  { file: /^runrunit\/projects\.json$/, schema: runrunitProject, isList: true },
  { file: /^runrunit\/tasks\.json$/, schema: runrunitTask, isList: true },
  { file: /^runrunit\/task_\d+_comments\.json$/, schema: runrunitComment, isList: true },
  {
    file: /^runrunit\/task_\d+_description\.json$/,
    schema: runrunitTaskDescription,
    isList: false,
  },
  { file: /^runrunit\/task_\d+_documents\.json$/, schema: runrunitDocument, isList: true },
  { file: /^runrunit\/teams\.json$/, schema: runrunitTeam, isList: true },
  { file: /^runrunit\/users\.json$/, schema: runrunitUser, isList: true },
  { file: /^task_types\.json$/, schema: runrunitTaskType, isList: true },
];

const fixtureFiles = [
  ...readdirSync(join(FIXTURES, 'runrunit')).map((name) => `runrunit/${name}`),
  ...readdirSync(FIXTURES).filter((name) => name.endsWith('.json')),
];

describe('saved Runrun.it responses', () => {
  test('every fixture has a contract: no saved response goes unchecked', () => {
    const unmatched = fixtureFiles.filter((file) => !contracts.some((c) => c.file.test(file)));
    expect(unmatched).toEqual([]);
  });

  test.each(fixtureFiles)('%s matches the shape the importer reads', (file) => {
    const contract = contracts.find((c) => c.file.test(file))!;
    const data: unknown = JSON.parse(readFileSync(join(FIXTURES, file), 'utf8'));
    const records = contract.isList ? (data as unknown[]) : [data];
    if (contract.isList) expect(Array.isArray(data)).toBe(true);
    for (const record of records) {
      const parsed = contract.schema.safeParse(record);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  test.each(fixtureFiles)('%s holds only synthetic e-mail addresses', (file) => {
    const text = readFileSync(join(FIXTURES, file), 'utf8');
    const domains = [...text.matchAll(/[\w.%+-]+@([\w-]+(?:\.[\w-]+)+)/g)].map((m) => m[1]);
    expect(domains.filter((domain) => !/(^|\.)example\.(com|org|net)$/.test(domain!))).toEqual([]);
  });
});
