// Finds migrations that patch what another migration of the same release created: a table, enum
// or view made one way and changed by a later file. The owner asked (2026-12-04) that the SQL
// building a database creates each object right the first time, so a change to something the
// release has not shipped yet belongs in the migration that created it. Read by
// migration-patches.regression.test.ts; see docs/development.md, "Migrations".
//
// It reads plain DDL statements. Changes made through dynamic SQL inside a DO block are not seen.

export type MigrationSource = { tag: string; sql: string };

/** A statement in `migration` that changes `object`, which the earlier `createdBy` created. */
export type Patch = { migration: string; object: string; createdBy: string };

const NAME = String.raw`(?:"?public"?\.)?"?(\w+)"?`;

/** Statements that create an object, each capturing its name. */
const CREATING = [
  new RegExp(String.raw`\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${NAME}`, 'gi'),
  new RegExp(String.raw`\bCREATE\s+TYPE\s+${NAME}\s+AS\s+ENUM`, 'gi'),
  new RegExp(String.raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+${NAME}`, 'gi'),
];

/** Statements that change an existing object, each capturing the object's name. */
const CHANGING = [
  new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${NAME}`, 'gi'),
  new RegExp(String.raw`\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${NAME}`, 'gi'),
  new RegExp(
    String.raw`\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:"?\w+"?\s+)?ON\s+(?:ONLY\s+)?${NAME}`,
    'gi',
  ),
  new RegExp(String.raw`\bALTER\s+TYPE\s+${NAME}`, 'gi'),
  new RegExp(String.raw`\b(?:ALTER|DROP)\s+VIEW\s+(?:IF\s+EXISTS\s+)?${NAME}`, 'gi'),
  new RegExp(String.raw`\bCREATE\s+OR\s+REPLACE\s+VIEW\s+${NAME}`, 'gi'),
  new RegExp(String.raw`\bCOMMENT\s+ON\s+(?:TABLE|VIEW|TYPE)\s+${NAME}`, 'gi'),
  new RegExp(String.raw`\bCOMMENT\s+ON\s+COLUMN\s+${NAME}\.`, 'gi'),
];

/** The SQL without its comments, so a word in a comment is never read as a statement. */
function withoutComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
}

function namesMatching(patterns: RegExp[], sql: string): string[] {
  const names: string[] = [];
  for (const pattern of patterns) {
    for (const match of sql.matchAll(pattern)) names.push(match[1]!.toLowerCase());
  }
  return names;
}

/**
 * Every change a migration makes to an object an earlier migration in `migrations` created.
 * Changes inside the migration that created the object are part of creating it, so they pass.
 */
export function findPatches(migrations: MigrationSource[]): Patch[] {
  const creatorOf = new Map<string, string>();
  const patches: Patch[] = [];

  for (const migration of migrations) {
    const sql = withoutComments(migration.sql);
    for (const object of new Set(namesMatching(CHANGING, sql))) {
      const createdBy = creatorOf.get(object);
      if (createdBy !== undefined && createdBy !== migration.tag) {
        patches.push({ migration: migration.tag, object, createdBy });
      }
    }
    for (const object of namesMatching(CREATING, sql)) {
      if (!creatorOf.has(object)) creatorOf.set(object, migration.tag);
    }
  }
  return patches;
}
