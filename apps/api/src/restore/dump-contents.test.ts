// Counting what a dump holds from the SQL pg_restore writes for it.
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { expect, test } from 'vitest';
import { DumpCounter } from './dump-contents.js';

const sql = [
  '\\restrict abc',
  'COPY public.__drizzle_migrations (id, hash, created_at) FROM stdin;',
  '1\tf00d\t1796000000000',
  '\\.',
  'SET statement_timeout = 0;',
  'COPY public.companies (id, name) FROM stdin;',
  '01C\tEmpresa',
  '\\.',
  '',
  'COPY public.users (id, name, is_bot) FROM stdin;',
  '01U\tAna\tf',
  '02U\tRobô\tt',
  '03U\tBruno\tf',
  '\\.',
  'COPY public.task_comments (id, body) FROM stdin;',
  '01M\tnão conta',
  '\\.',
  'COPY public.tasks (id, title) FROM stdin;',
  // A person's text: what looks like an end or a table is inside a row, with its backslash doubled.
  '01T\tC:\\\\.pasta\\nCOPY public.tasks (id) FROM stdin;',
  '\\\\.',
  '03T\tAção',
  '\\.',
  'COPY public.clients (id) FROM stdin;',
  '\\.',
  'CREATE INDEX tasks_idx ON public.tasks USING btree (id);',
  '',
].join('\n');

test.each([1, 7, 100_000])('counts rows however the text is cut (%i bytes)', async (size) => {
  const bytes = Buffer.from(sql);
  const pieces: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += size) pieces.push(bytes.subarray(at, at + size));
  const counter = new DumpCounter();

  await pipeline(Readable.from(pieces), counter);

  expect(counter.counts).toEqual({
    companies: 1,
    people: 2,
    clients: 0,
    projects: 0,
    boards: 0,
    tasks: 3,
    timeEntries: 0,
    attachments: 0,
  });
  expect(counter.textBytes).toBe(bytes.length);
  expect(counter.migrations).toEqual([{ hash: 'f00d', created_at: '1796000000000' }]);
  expect(counter.isRestricted).toBe(true);
});
