// What every entity of the Runrun.it import shares (spec §10): the `external_refs` mapping from
// Runrun.it ids to ours, the counts each import reports, and the importer actor.
//
// The mapping is what makes a re-run an update instead of a duplicate: before creating anything,
// an import looks up the Runrun.it id in `external_refs` (source `runrunit`, one `entity_type`
// per kind of row).
import { externalRefs, type Db, type Tx } from '@rr/db';
import { cleanMultilineText, cleanText, newId, type Actor } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { CommandContext } from '../commands/bus.js';

export const SOURCE = 'runrunit';

/** What one import did. `problems` say why each skipped record was skipped. */
export type ImportCounts = {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  problems: string[];
};

export function noCounts(): ImportCounts {
  return { created: 0, updated: 0, unchanged: 0, skipped: 0, problems: [] };
}

export function addCounts(total: ImportCounts, more: ImportCounts): ImportCounts {
  return {
    created: total.created + more.created,
    updated: total.updated + more.updated,
    unchanged: total.unchanged + more.unchanged,
    skipped: total.skipped + more.skipped,
    problems: [...total.problems, ...more.problems],
  };
}

/** Records a skipped record and why. */
export function skip(counts: ImportCounts, problem: string): void {
  counts.skipped += 1;
  counts.problems.push(problem);
}

/** The importer as an actor of `companyId` (spec §10: imports go through the same commands). */
export function importerActor(companyId: string): Actor {
  return { kind: 'importer', id: 'importer', companyId, userId: null, role: null };
}

/**
 * Our ids of the company's imported `entityType` rows, by Runrun.it id. With `externalIds`, only
 * those (Runrun.it ids are strings here: user ids are slugs, the others numbers).
 */
export async function importedIds(
  tx: Db | Tx,
  companyId: string,
  entityType: string,
  externalIds?: readonly string[],
): Promise<Map<string, string>> {
  if (externalIds && externalIds.length === 0) return new Map();
  const conditions = [
    eq(externalRefs.companyId, companyId),
    eq(externalRefs.source, SOURCE),
    eq(externalRefs.entityType, entityType),
  ];
  if (externalIds) conditions.push(inArray(externalRefs.externalId, [...new Set(externalIds)]));
  const refs = await tx
    .select({ externalId: externalRefs.externalId, internalId: externalRefs.internalId })
    .from(externalRefs)
    .where(and(...conditions));
  return new Map(refs.map((ref) => [ref.externalId, ref.internalId]));
}

/** Maps the Runrun.it `externalId` of an `entityType` to our row `internalId`. */
export async function addImportedId(
  tx: Tx,
  ctx: CommandContext,
  entityType: string,
  externalId: string,
  internalId: string,
): Promise<void> {
  await tx.insert(externalRefs).values({
    id: newId(),
    companyId: ctx.actor.companyId,
    source: SOURCE,
    entityType,
    externalId,
    internalId,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  });
}

/** Runrun.it ids of the records, as `external_refs` keeps them. */
export function externalIdsOf(records: readonly { id: string | number }[]): string[] {
  return records.map((record) => String(record.id));
}

/** A Runrun.it time (`2026-11-11T10:26:49-03:00`) as a Date; null stays null. */
export function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * `text` cut to `max` characters, for Runrun.it values longer than our columns. Characters as
 * PostgreSQL counts them (code points), so a cut never leaves half an emoji behind.
 */
export function cut(text: string, max: number): string {
  const characters = [...text];
  return characters.length <= max ? text : characters.slice(0, max).join('');
}

/**
 * A Runrun.it name or title as it is kept here: cleaned like text people type (@rr/shared
 * text.ts), then cut to the column. Cleaned again after the cut, which may end on a space.
 */
export function importedText(text: string, max: number): string {
  return cleanText(cut(cleanText(text), max));
}

/** A Runrun.it comment as it is kept here: cleaned as multi-line text, then cut to `max`. */
export function importedMultilineText(text: string, max: number): string {
  return cleanMultilineText(cut(cleanMultilineText(text), max));
}
