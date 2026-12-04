// Imports the clients from Runrun.it (GET /clients; spec §10). A client hidden in Runrun.it
// (`is_visible: false`) is kept here as inactive, for the projects that still use it.
import { clients, type Tx } from '@rr/db';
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
  type ImportCounts,
} from './imported-rows.js';

const ENTITY_TYPE = 'client';

/** One client as GET /clients returns it (only the fields we use). */
export const runrunitClientRecord = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  is_visible: z.boolean().nullable().optional(),
  /** Runrun.it's "Código" of the client, free text; null or empty when there is none. */
  custom_field: z.string().nullable().optional(),
});

type ClientRow = typeof clients.$inferSelect;
type ClientFields = { name: string; isActive: boolean; code: string | null };

async function lockClients(tx: Tx, ids: string[]): Promise<Map<string, ClientRow>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select().from(clients).where(inArray(clients.id, ids)).for('update');
  return new Map(rows.map((row) => [row.id, row]));
}

async function createImportedClient(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  externalId: string,
  fields: ClientFields,
): Promise<void> {
  const clientId = newId();
  await tx.insert(clients).values({
    id: clientId,
    companyId: ctx.actor.companyId,
    ...fields,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  });
  await addImportedId(tx, ctx, ENTITY_TYPE, externalId, clientId);
  io.emit({
    type: 'client.imported',
    entityType: ENTITY_TYPE,
    entityId: clientId,
    payload: { source: SOURCE, externalId, before: null, after: fields },
  });
}

async function updateImportedClient(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  existing: ClientRow,
  externalId: string,
  fields: ClientFields,
): Promise<boolean> {
  const { before, after, changed } = changedFields(existing, fields);
  if (!changed) return false;
  await tx
    .update(clients)
    .set({ ...after, updatedAt: ctx.now })
    .where(eq(clients.id, existing.id));
  io.emit({
    type: 'client.imported',
    entityType: ENTITY_TYPE,
    entityId: existing.id,
    payload: { source: SOURCE, externalId, before, after },
  });
  return true;
}

/**
 * Creates or updates the clients of one GET /clients page. Input: `{ records }`. Emits
 * `client.imported` per created or changed client.
 */
export const importClientsCommand = defineCommand({
  name: 'clients.import',
  input: z.strictObject({ records: z.array(runrunitClientRecord) }),
  async run(tx, ctx, input, io): Promise<ImportCounts> {
    const counts = noCounts();
    const companyId = ctx.actor.companyId;
    const ourIds = await importedIds(tx, companyId, ENTITY_TYPE, externalIdsOf(input.records));
    const rows = await lockClients(tx, [...ourIds.values()]);

    for (const client of input.records) {
      const name = importedText(client.name, 255);
      if (name === '') {
        skip(counts, `client ${client.id}: no name`);
        continue;
      }
      const externalId = String(client.id);
      const code = importedText(client.custom_field ?? '', 100);
      const fields = {
        name,
        isActive: client.is_visible !== false,
        code: code === '' ? null : code,
      };
      const existing = rows.get(ourIds.get(externalId) ?? '');
      if (!existing) {
        await createImportedClient(tx, ctx, io, externalId, fields);
        counts.created += 1;
      } else if (await updateImportedClient(tx, ctx, io, existing, externalId, fields)) {
        counts.updated += 1;
      } else {
        counts.unchanged += 1;
      }
    }
    return counts;
  },
});
