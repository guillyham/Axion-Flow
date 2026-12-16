// Refuses a database that applied a migration whose file has changed since. Drizzle's migrator
// records each applied migration's hash but never compares it, and never runs an applied
// migration again, so an edit (unreleased migrations are edited in place, docs/development.md,
// "Migrations") would silently never reach that database.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';

export class EditedMigrationError extends Error {
  readonly tags: string[];
  constructor(tags: string[]) {
    super(
      tags
        .map((tag) => `${tag} changed after this database applied it.`)
        .concat(
          'A database never runs a migration again, so it would miss the change: rebuild this ' +
            'development database, or apply the change to it by hand (docs/development.md, "Migrations").',
        )
        .join(' '),
    );
    this.name = 'EditedMigrationError';
    this.tags = tags;
  }
}

type JournalEntry = { tag: string; when: number };
/** A row of `__drizzle_migrations`. */
export type AppliedMigration = { hash: string; created_at: string };

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * The hashes Drizzle may have recorded for a migration file: as it is, and with the other line
 * endings, since git checks the files out with CRLF on Windows and LF elsewhere.
 */
function acceptedHashes(folder: string, tag: string): Set<string> {
  const text = readFileSync(join(folder, `${tag}.sql`), 'utf8');
  const lineFeeds = text.replaceAll('\r\n', '\n');
  return new Set([sha256(text), sha256(lineFeeds), sha256(lineFeeds.replaceAll('\n', '\r\n'))]);
}

async function appliedMigrations(db: Db): Promise<AppliedMigration[]> {
  const table = await queryRows<{ name: string | null }>(
    db,
    sql`SELECT to_regclass('public.__drizzle_migrations')::text AS name`,
  );
  if (!table[0]?.name) return [];
  return queryRows<AppliedMigration>(
    db,
    sql`SELECT hash, created_at::text AS created_at FROM public.__drizzle_migrations`,
  );
}

/** Throws EditedMigrationError when a migration of `folder` this database applied has changed. */
export async function assertNoEditedMigrations(db: Db, folder: string): Promise<void> {
  const edited = editedMigrations(await appliedMigrations(db), folder);
  if (edited.length > 0) throw new EditedMigrationError(edited);
}

/**
 * The migrations of `folder` among `applied` whose file has changed since.
 * A database that ran the retired chain recorded its 0017 at the baseline's time and never ran the
 * baseline, so the baseline is checked only on databases that started at it. The retired chain's
 * own rows are history and are not checked.
 */
export function editedMigrations(applied: readonly AppliedMigration[], folder: string): string[] {
  if (applied.length === 0) return [];

  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
    entries: JournalEntry[];
  };
  const [baseline, ...later] = journal.entries;
  if (!baseline) return [];
  const startedAtBaseline = applied.every((row) => Number(row.created_at) >= baseline.when);
  const checked = startedAtBaseline ? [baseline, ...later] : later;

  const edited: string[] = [];
  for (const entry of checked) {
    const rows = applied.filter((row) => Number(row.created_at) === entry.when);
    if (rows.length === 0) continue;
    const accepted = acceptedHashes(folder, entry.tag);
    if (rows.some((row) => !accepted.has(row.hash))) edited.push(entry.tag);
  }
  return edited;
}
