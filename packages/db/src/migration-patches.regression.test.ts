// Regression (owner, 2026-12-04): sixteen migrations created tables and enums and then altered
// them in later files of the same, still unreleased work (0008 added columns to the automation
// tables 0003 had just created; 0016 loosened a column 0009 had just added). The squash into
// 0000_baseline.sql removed them; this keeps new ones out. Until a release ships them, a table,
// enum or view a migration created is changed by editing that migration, not by another file.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { findPatches, type MigrationSource } from './migration-patches.js';
import { migrationsFolder } from './migrate.js';
import { retiredChainFolder } from './retired-chain.js';

/**
 * The last migration a release shipped. Installations upgrade from it in place, so it and the
 * ones before it are never edited, and later migrations may change what they created. Move it
 * to the release's last migration when a release ships. It is main's last migration before
 * backups: installations are updated from main, so one may have run any of these, and 0023
 * rebuilds the activity log's view instead of editing 0020 (as 0020 did instead of editing 0018).
 */
const LAST_RELEASED_MIGRATION = '0022_recent_tasks';

function migrationsIn(folder: string): MigrationSource[] {
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  return journal.entries.map(({ tag }) => ({
    tag,
    sql: readFileSync(join(folder, `${tag}.sql`), 'utf8'),
  }));
}

test('no unreleased migration changes a table, enum or view another unreleased one created', () => {
  const migrations = migrationsIn(migrationsFolder);
  const released = migrations.findIndex((migration) => migration.tag === LAST_RELEASED_MIGRATION);
  expect(released, `${LAST_RELEASED_MIGRATION} is in the journal`).toBeGreaterThanOrEqual(0);

  const patches = findPatches(migrations.slice(released + 1)).map(
    (patch) =>
      `${patch.migration} changes ${patch.object}, which ${patch.createdBy} created: ` +
      `put the change in ${patch.createdBy} (docs/development.md, "Migrations")`,
  );

  expect(patches).toEqual([]);
});

test('the patches the squash removed are the kind this finds', () => {
  const patches = findPatches(migrationsIn(retiredChainFolder));

  expect(patches).toContainEqual({
    migration: '0008_personal_automation_rules',
    object: 'personal_automation_actions',
    createdBy: '0003_personal_automations_sprint_participants',
  });
  expect(patches).toContainEqual({
    migration: '0016_planned_assignees',
    object: 'task_planned_estimates',
    createdBy: '0009_board_automation_rules',
  });
  expect(patches).toContainEqual({
    migration: '0008_personal_automation_rules',
    object: 'personal_automation_actions_kind',
    createdBy: '0003_personal_automations_sprint_participants',
  });
  expect(patches).toContainEqual({
    migration: '0015_sprint_participant_counted',
    object: 'report_sprint_participants',
    createdBy: '0003_personal_automations_sprint_participants',
  });
});

test('changes inside the migration that creates a table are part of creating it', () => {
  const patches = findPatches([
    {
      tag: '0001_notes',
      sql: `CREATE TABLE "notes" ("id" char(26) PRIMARY KEY);
            ALTER TABLE "notes" ADD CONSTRAINT "notes_id_check" CHECK ("id" <> '');
            CREATE INDEX "notes_id_idx" ON "notes" USING btree ("id");`,
    },
  ]);

  expect(patches).toEqual([]);
});

test('a later migration may change what a released migration created', () => {
  // Only the migrations after the release line are read, so tables from before it are unknown.
  const patches = findPatches([
    { tag: '0001_task_colour', sql: 'ALTER TABLE "tasks" ADD COLUMN "colour" text;' },
  ]);

  expect(patches).toEqual([]);
});

test('words in comments are not statements', () => {
  const patches = findPatches([
    { tag: '0001_notes', sql: 'CREATE TABLE notes (id char(26));' },
    {
      tag: '0002_cards',
      sql: '-- unlike ALTER TABLE notes, this only adds cards\nCREATE TABLE cards (id char(26));',
    },
  ]);

  expect(patches).toEqual([]);
});
