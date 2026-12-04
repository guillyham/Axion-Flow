// Imports the company's task types from Runrun.it (spec §10; delivery 1 I1).
//
// Runrun.it ids map to ours through `external_refs` (source `runrunit`, entity `task_type`), so
// a re-run updates instead of duplicating: a type renamed or hidden in Runrun.it is renamed or
// hidden here, and an unchanged one is left alone with no event. Runrun.it has no short names
// and no chainable types (spec §22), so imported types start with neither; a short name set
// here later is never touched by a re-import. Chain rules live on boards (A8), not on types.
import { externalRefs, taskTypes, type Db, type Tx } from '@rr/db';
import { nameInput, newId } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  defineCommand,
  executeCommand,
  type CommandContext,
  type CommandIO,
} from '../commands/bus.js';
import { changedFields } from '../commands/changes.js';
import { importerActor } from './imported-rows.js';
import type { RunrunitClient } from './runrunit-client.js';

const SOURCE = 'runrunit';
const ENTITY_TYPE = 'task_type';

/**
 * One task type as GET /task_types returns it (only the fields we use; the others, such as
 * `avg_delivery`, are dropped). `standard_effort_time` is in seconds; `color` has no `#`.
 */
export const runrunitTaskType = z.object({
  id: z.number().int().positive(),
  name: nameInput,
  is_visible: z.boolean(),
  standard_effort_time: z.number().int().nonnegative().nullable().optional(),
  color: z.string().nullable().optional(),
  is_default: z.boolean().nullable().optional(),
});

export type RunrunitTaskType = z.input<typeof runrunitTaskType>;

/** The fields of a task type that come from Runrun.it. */
type ImportedFields = {
  name: string;
  color: string | null;
  isHidden: boolean;
  standardEffortMinutes: number | null;
  isDefault: boolean;
};

/** `35d411` → `#35d411`. Anything that is not a hex colour becomes no colour. */
export function toCssColor(color: string | null | undefined): string | null {
  const hex = (color ?? '').trim().replace(/^#/, '');
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return null;
  return `#${hex}`;
}

function toImportedFields(type: z.output<typeof runrunitTaskType>): ImportedFields {
  const effortSeconds = type.standard_effort_time ?? null;
  return {
    name: type.name,
    color: toCssColor(type.color),
    isHidden: !type.is_visible,
    standardEffortMinutes: effortSeconds === null ? null : Math.round(effortSeconds / 60),
    isDefault: type.is_default === true,
  };
}

/** The Runrun.it id of each of the company's imported types, mapped to our type id. */
async function importedTypeIds(tx: Tx, companyId: string): Promise<Map<string, string>> {
  const refs = await tx
    .select({ externalId: externalRefs.externalId, internalId: externalRefs.internalId })
    .from(externalRefs)
    .where(
      and(
        eq(externalRefs.companyId, companyId),
        eq(externalRefs.source, SOURCE),
        eq(externalRefs.entityType, ENTITY_TYPE),
      ),
    );
  return new Map(refs.map((ref) => [ref.externalId, ref.internalId]));
}

export type ImportCounts = { created: number; updated: number; unchanged: number };

type TaskTypeRow = typeof taskTypes.$inferSelect;

/** What one Runrun.it type needs to land here: its id there and our fields for it. */
type IncomingType = { externalId: string; fields: ImportedFields };

/** The company's imported types, locked, by their Runrun.it id. */
async function lockImportedTypes(tx: Tx, companyId: string): Promise<Map<string, TaskTypeRow>> {
  const typeIdByExternalId = await importedTypeIds(tx, companyId);
  if (typeIdByExternalId.size === 0) return new Map();
  const rows = await tx
    .select()
    .from(taskTypes)
    .where(inArray(taskTypes.id, [...typeIdByExternalId.values()]))
    .for('update');
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const byExternalId = new Map<string, TaskTypeRow>();
  for (const [externalId, typeId] of typeIdByExternalId) {
    const row = rowsById.get(typeId);
    if (row) byExternalId.set(externalId, row);
  }
  return byExternalId;
}

/** A new type with its `external_refs` row; no short name and not chainable (spec §22). */
async function createImportedType(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  incoming: IncomingType,
): Promise<void> {
  const companyId = ctx.actor.companyId;
  const after = { ...incoming.fields, shortName: null, isChainable: false };
  const typeId = newId();
  await tx
    .insert(taskTypes)
    .values({ id: typeId, companyId, ...after, createdAt: ctx.now, updatedAt: ctx.now });
  await tx.insert(externalRefs).values({
    id: newId(),
    companyId,
    source: SOURCE,
    entityType: ENTITY_TYPE,
    externalId: incoming.externalId,
    internalId: typeId,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  });
  io.emit({
    type: 'task_type.imported',
    entityType: ENTITY_TYPE,
    entityId: typeId,
    payload: { source: SOURCE, externalId: incoming.externalId, before: null, after },
  });
}

/** Brings an imported type up to date. Returns false, writing nothing, when nothing changed. */
async function updateImportedType(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  existing: TaskTypeRow,
  incoming: IncomingType,
): Promise<boolean> {
  const { before, after, changed } = changedFields(existing, incoming.fields);
  if (!changed) return false;
  await tx
    .update(taskTypes)
    .set({ ...after, updatedAt: ctx.now })
    .where(eq(taskTypes.id, existing.id));
  io.emit({
    type: 'task_type.imported',
    entityType: ENTITY_TYPE,
    entityId: existing.id,
    payload: { source: SOURCE, externalId: incoming.externalId, before, after },
  });
  return true;
}

/**
 * Creates or updates the actor's company's types from Runrun.it's list, in one transaction.
 * Input: `{ types }`, the GET /task_types answer. Emits `task_type.imported` per created or
 * changed type. Meant for the importer actor (spec §10: guard rules skipped, no reactive rules).
 */
export const importTaskTypesCommand = defineCommand({
  name: 'taskTypes.import',
  input: z.strictObject({ types: z.array(runrunitTaskType) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts: ImportCounts = { created: 0, updated: 0, unchanged: 0 };
    const imported = await lockImportedTypes(tx, ctx.actor.companyId);

    for (const type of input.types) {
      const incoming = { externalId: String(type.id), fields: toImportedFields(type) };
      const existing = imported.get(incoming.externalId);
      if (!existing) {
        await createImportedType(tx, ctx, io, incoming);
        counts.created += 1;
      } else if (await updateImportedType(tx, ctx, io, existing, incoming)) {
        counts.updated += 1;
      } else {
        counts.unchanged += 1;
      }
    }
    return counts;
  },
});

/**
 * Reads the task types from Runrun.it with one GET /task_types and imports them into
 * `companyId`. Returns the counts and how many requests the client has sent.
 */
export async function importTaskTypes(deps: {
  db: Db;
  client: RunrunitClient;
  companyId: string;
  now: Date;
}): Promise<ImportCounts & { requests: number }> {
  const answer = await deps.client.get('/task_types');
  const parsed = z.array(runrunitTaskType).safeParse(answer);
  if (!parsed.success) {
    throw new Error('Runrun.it GET /task_types did not answer with a list of task types');
  }
  const ctx = { actor: importerActor(deps.companyId), now: deps.now };
  const { result } = await executeCommand(deps.db, ctx, importTaskTypesCommand, {
    types: parsed.data,
  });
  return { requests: deps.client.requestCount, ...result };
}
