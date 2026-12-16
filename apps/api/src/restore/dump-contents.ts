// What a database dump holds, counted from the SQL `pg_restore --file=-` writes for it: reading it
// to its end also proves the dump is whole. Only lines are looked at, in a single pass, so a
// database of gigabytes takes no memory.
import { Writable } from 'node:stream';
import type { RestoreCounts } from '@rr/shared';

const COUNTED: Record<string, keyof RestoreCounts | 'companies'> = {
  users: 'people',
  clients: 'clients',
  projects: 'projects',
  boards: 'boards',
  tasks: 'tasks',
  time_entries: 'timeEntries',
  attachments: 'attachments',
  companies: 'companies',
};

const NEW_LINE = 0x0a;
/** `COPY public.tasks (id, number, …) FROM stdin;`: longer than any of ours. */
const COPY_LINE = /^COPY public\.("?)([a-z_]+)\1 \((.*)\) FROM stdin;$/;

export class DumpCounter extends Writable {
  readonly counts: RestoreCounts & { companies: number } = {
    people: 0,
    clients: 0,
    projects: 0,
    boards: 0,
    tasks: 0,
    timeEntries: 0,
    attachments: 0,
    companies: 0,
  };
  /** How much SQL there is: what the restored tables need is worked out from it. */
  textBytes = 0;
  /** The start of a line whose end has not come yet. */
  #rest: Buffer = Buffer.alloc(0);
  #table: { counted: (typeof COUNTED)[string] | undefined; botColumn: number } | null = null;

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error) => void): void {
    this.textBytes += chunk.length;
    const bytes = this.#rest.length ? Buffer.concat([this.#rest, chunk]) : chunk;
    let start = 0;
    for (let end = bytes.indexOf(NEW_LINE); end !== -1; end = bytes.indexOf(NEW_LINE, start)) {
      this.#line(bytes, start, end);
      start = end + 1;
    }
    this.#rest = Buffer.from(bytes.subarray(start));
    done();
  }

  #line(bytes: Buffer, start: number, end: number): void {
    if (this.#table === null) {
      if (bytes[start] !== 0x43 /* C */) return;
      const copy = COPY_LINE.exec(bytes.toString('utf8', start, end).replace(/\r$/, ''));
      if (!copy) return;
      const columns = copy[3]!.split(', ');
      this.#table = {
        counted: COUNTED[copy[2]!],
        botColumn: copy[2] === 'users' ? columns.indexOf('is_bot') : -1,
      };
      return;
    }
    // `\.` alone ends the rows; in a row's text a backslash is written twice.
    const isLast = bytes[start] === 0x5c && bytes[start + 1] === 0x2e && end - start <= 3;
    if (isLast) {
      this.#table = null;
      return;
    }
    const { counted, botColumn } = this.#table;
    if (counted === undefined) return;
    if (botColumn !== -1 && bytes.toString('utf8', start, end).split('\t')[botColumn] === 't')
      return;
    this.counts[counted] += 1;
  }
}
