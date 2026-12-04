// Imports the projects from Runrun.it (GET /projects; spec §10). Every project here belongs to a
// client, so the clients are imported first; a project whose client was not imported is skipped
// and named in the problems. Runrun.it's project groups and sub-groups have no place here yet.
// Its start and desired dates come as midnight or 23:59:59 of a day in the company's time zone
// (`2026-11-30T23:59:59-03:00`): the day written there is the day kept.
import { projects, type Tx } from '@rr/db';
import { newId } from '@rr/shared';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from '../commands/bus.js';
import { changedFields } from '../commands/changes.js';
import {
  addImportedId,
  importedText,
  externalIdsOf,
  importedIds,
  noCounts,
  skip,
  SOURCE,
  toDate,
  type ImportCounts,
} from './imported-rows.js';

const ENTITY_TYPE = 'project';

/** One project as GET /projects returns it (only the fields we use). */
export const runrunitProject = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  client_id: z.number().int().positive().nullable(),
  is_closed: z.boolean().nullable().optional(),
  start_date: z.string().nullable().optional(),
  desired_date: z.string().nullable().optional(),
  close_date: z.string().nullable().optional(),
  is_public: z.boolean().nullable().optional(),
  created_at: z.string().nullable().optional(),
});

export type RunrunitProject = z.output<typeof runrunitProject>;

type ProjectRow = typeof projects.$inferSelect;

/** A project as an import compares and the events name it: times as ISO strings. */
type ProjectFields = {
  clientId: string;
  name: string;
  isClosed: boolean;
  closedAt: string | null;
  startsOn: string | null;
  desiredDueOn: string | null;
  isVisibleToEveryone: boolean;
  createdAt?: string;
};

/** The day written in a Runrun.it date (`2026-11-30T23:59:59-03:00` → `2026-11-30`), or none. */
function dayOf(value: string | null | undefined): string | null {
  return value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

function fieldsOf(project: RunrunitProject, clientId: string, name: string): ProjectFields {
  const isClosed = project.is_closed === true;
  const createdAt = toDate(project.created_at)?.toISOString();
  return {
    clientId,
    name,
    isClosed,
    closedAt: isClosed ? (toDate(project.close_date)?.toISOString() ?? null) : null,
    startsOn: dayOf(project.start_date),
    desiredDueOn: dayOf(project.desired_date),
    isVisibleToEveryone: project.is_public !== false,
    ...(createdAt === undefined ? {} : { createdAt }),
  };
}

/** The row as `ProjectFields`, to compare with what Runrun.it sends. */
function stateOf(row: ProjectRow): ProjectFields {
  return {
    clientId: row.clientId,
    name: row.name,
    isClosed: row.isClosed,
    closedAt: row.closedAt?.toISOString() ?? null,
    startsOn: row.startsOn,
    desiredDueOn: row.desiredDueOn,
    isVisibleToEveryone: row.isVisibleToEveryone,
    createdAt: row.createdAt.toISOString(),
  };
}

/** `ProjectFields` (or some of them) as columns: the times back to dates. */
function columnsOf(fields: Partial<ProjectFields>) {
  const { closedAt, createdAt, ...rest } = fields;
  return {
    ...rest,
    ...(closedAt === undefined ? {} : { closedAt: closedAt === null ? null : new Date(closedAt) }),
    ...(createdAt === undefined ? {} : { createdAt: new Date(createdAt) }),
  };
}

async function lockProjects(tx: Tx, ids: string[]): Promise<Map<string, ProjectRow>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select().from(projects).where(inArray(projects.id, ids)).for('update');
  return new Map(rows.map((row) => [row.id, row]));
}

async function createImportedProject(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  externalId: string,
  fields: ProjectFields,
): Promise<void> {
  const projectId = newId();
  await tx.insert(projects).values({
    id: projectId,
    companyId: ctx.actor.companyId,
    ...fields,
    closedAt: fields.closedAt === null ? null : new Date(fields.closedAt),
    createdAt: fields.createdAt === undefined ? ctx.now : new Date(fields.createdAt),
    updatedAt: ctx.now,
  });
  await addImportedId(tx, ctx, ENTITY_TYPE, externalId, projectId);
  io.emit({
    type: 'project.imported',
    entityType: ENTITY_TYPE,
    entityId: projectId,
    payload: { source: SOURCE, externalId, before: null, after: fields },
  });
}

async function updateImportedProject(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  existing: ProjectRow,
  externalId: string,
  fields: ProjectFields,
): Promise<boolean> {
  const { before, after, changed } = changedFields(stateOf(existing), fields);
  if (!changed) return false;
  await tx
    .update(projects)
    .set({ ...columnsOf(after), updatedAt: ctx.now })
    .where(eq(projects.id, existing.id));
  io.emit({
    type: 'project.imported',
    entityType: ENTITY_TYPE,
    entityId: existing.id,
    payload: { source: SOURCE, externalId, before, after },
  });
  return true;
}

/**
 * Creates or updates the projects of one GET /projects page. Input: `{ records }`. Emits
 * `project.imported` per created or changed project.
 */
export const importProjectsCommand = defineCommand({
  name: 'projects.import',
  input: z.strictObject({ records: z.array(runrunitProject) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const companyId = ctx.actor.companyId;
    const ourIds = await importedIds(tx, companyId, ENTITY_TYPE, externalIdsOf(input.records));
    const rows = await lockProjects(tx, [...ourIds.values()]);
    const clientRunrunitIds = input.records.map((project) => String(project.client_id));
    const clientIds = await importedIds(tx, companyId, 'client', clientRunrunitIds);

    for (const project of input.records) {
      const name = importedText(project.name, 255);
      const clientId = clientIds.get(String(project.client_id));
      if (name === '' || !clientId) {
        const why = name === '' ? 'no name' : `client ${project.client_id} not imported`;
        skip(counts, `project ${project.id}: ${why}`);
        continue;
      }
      const externalId = String(project.id);
      const fields = fieldsOf(project, clientId, name);
      const existing = rows.get(ourIds.get(externalId) ?? '');
      if (!existing) {
        await createImportedProject(tx, ctx, io, externalId, fields);
        counts.created += 1;
      } else if (await updateImportedProject(tx, ctx, io, existing, externalId, fields)) {
        counts.updated += 1;
      } else {
        counts.unchanged += 1;
      }
    }
    return counts;
  },
});
