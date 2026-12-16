// What a database dump holds, counted from the SQL `pg_restore --file=-` writes for it: reading it
// to its end also proves the dump is whole. Only lines are looked at, in a single pass, so a
// database of gigabytes takes no memory.
import { Writable } from 'node:stream';
import type { AppliedMigration } from '@rr/db';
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

const MIGRATIONS_TABLE = '__drizzle_migrations';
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
  /** The migrations the dumped database had applied. */
  readonly migrations: AppliedMigration[] = [];
  /**
   * Whether `pg_restore` began with `\restrict`, which keeps anything a made-up dump holds from
   * being taken by `psql` as a command of its own (`\!` runs a program). Tools from before
   * August 2025 do not. Only looked for at the top: the dump itself could say it further down.
   */
  isRestricted = false;
  #isAtTop = true;
  /** The start of a line whose end has not come yet. */
  #rest: Buffer = Buffer.alloc(0);
  #table: {
    name: string;
    columns: string[];
    counted: (typeof COUNTED)[string] | undefined;
  } | null = null;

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

  /** Comments and empty lines aside, the first line is `pg_restore`'s own. */
  #lookForRestrict(line: string): void {
    if (line === '' || line.startsWith('--')) return;
    this.isRestricted = line.startsWith('\\restrict ');
    this.#isAtTop = false;
  }

  #line(bytes: Buffer, start: number, end: number): void {
    if (this.#table === null) {
      if (this.#isAtTop) this.#lookForRestrict(bytes.toString('latin1', start, end).trim());
      if (bytes[start] !== 0x43 /* C */) return;
      const copy = COPY_LINE.exec(bytes.toString('utf8', start, end).replace(/\r$/, ''));
      if (!copy) return;
      const name = copy[2]!;
      this.#table = { name, columns: copy[3]!.split(', '), counted: COUNTED[name] };
      return;
    }
    // `\.` alone ends the rows; in a row's text a backslash is written twice.
    const isLast = bytes[start] === 0x5c && bytes[start + 1] === 0x2e && end - start <= 3;
    if (isLast) {
      this.#table = null;
      return;
    }
    const { name, columns, counted } = this.#table;
    const valueOf = (column: string) =>
      bytes.toString('utf8', start, end).replace(/\r$/, '').split('\t')[columns.indexOf(column)];
    if (name === MIGRATIONS_TABLE)
      this.migrations.push({ hash: valueOf('hash')!, created_at: valueOf('created_at')! });
    if (counted === undefined) return;
    if (name === 'users' && valueOf('is_bot') === 't') return;
    this.counts[counted] += 1;
  }
}
