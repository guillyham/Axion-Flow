// The names one page of Configurações › Log de atividades needs, looked up together: a query per
// kind of thing for the names they have now, then, for what is gone (a deleted board, team or
// stage), the name its own last event gave it. Everything is read within the company only. The
// log is for administrators, who see the whole company (visibility.ts), so no name is hidden.
import {
  apiTokens,
  boardAutomations,
  boardStages,
  boards,
  clients,
  customReports,
  events,
  holidays,
  justificationReasons,
  permissionProfiles,
  projects,
  tags,
  taskTypes,
  teams,
  users,
  webhooks,
  type Db,
} from '@rr/db';
import type { EventType } from '@rr/shared';
import { and, desc, eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { NameKind, NameLookup } from './sentence-kit.js';
import type { NameReference } from './sentences.js';

type NameTable = { table: PgTable; id: PgColumn; name: PgColumn; companyId: PgColumn };

/** Where each kind's names are now. */
const NAME_TABLES: Record<NameKind, NameTable> = {
  person: { table: users, id: users.id, name: users.name, companyId: users.companyId },
  team: { table: teams, id: teams.id, name: teams.name, companyId: teams.companyId },
  board: { table: boards, id: boards.id, name: boards.name, companyId: boards.companyId },
  stage: {
    table: boardStages,
    id: boardStages.id,
    name: boardStages.name,
    companyId: boardStages.companyId,
  },
  taskType: {
    table: taskTypes,
    id: taskTypes.id,
    name: taskTypes.name,
    companyId: taskTypes.companyId,
  },
  project: { table: projects, id: projects.id, name: projects.name, companyId: projects.companyId },
  client: { table: clients, id: clients.id, name: clients.name, companyId: clients.companyId },
  profile: {
    table: permissionProfiles,
    id: permissionProfiles.id,
    name: permissionProfiles.name,
    companyId: permissionProfiles.companyId,
  },
  tag: { table: tags, id: tags.id, name: tags.name, companyId: tags.companyId },
  justificationReason: {
    table: justificationReasons,
    id: justificationReasons.id,
    name: justificationReasons.name,
    companyId: justificationReasons.companyId,
  },
  webhook: { table: webhooks, id: webhooks.id, name: webhooks.name, companyId: webhooks.companyId },
  apiToken: {
    table: apiTokens,
    id: apiTokens.id,
    name: apiTokens.name,
    companyId: apiTokens.companyId,
  },
  customReport: {
    table: customReports,
    id: customReports.id,
    name: customReports.name,
    companyId: customReports.companyId,
  },
  boardAutomation: {
    table: boardAutomations,
    id: boardAutomations.id,
    name: boardAutomations.name,
    companyId: boardAutomations.companyId,
  },
  holiday: { table: holidays, id: holidays.id, name: holidays.name, companyId: holidays.companyId },
};

/**
 * Kinds whose events name them in the payload, not as the event's entity: a stage and a board
 * rule are events of their board, a holiday of the company.
 */
const NAMED_IN_PAYLOAD: Partial<Record<NameKind, string>> = {
  stage: 'stageId',
  boardAutomation: 'automationId',
  holiday: 'holidayId',
};

/**
 * The events that name each kind of thing, and so hold the name a gone one last had. Only these:
 * a board's other events name its stages and rules, a person's their holidays.
 */
const NAMING_EVENTS: Record<NameKind, readonly EventType[]> = {
  person: ['user.created', 'user.updated', 'user.imported', 'user.deleted', 'user.merged'],
  team: ['team.created', 'team.updated', 'team.imported', 'team.deleted'],
  board: ['board.created', 'board.updated', 'board.imported', 'board.deleted'],
  stage: [
    'board.stage_created',
    'board.stage_updated',
    'board.stage_imported',
    'board.stage_removed',
  ],
  taskType: ['task_type.created', 'task_type.updated', 'task_type.imported'],
  project: ['project.created', 'project.updated', 'project.imported'],
  client: ['client.created', 'client.updated', 'client.imported'],
  profile: [
    'permission_profile.created',
    'permission_profile.updated',
    'permission_profile.deleted',
  ],
  tag: ['tag.created', 'tag.updated'],
  justificationReason: ['justification_reason.created', 'justification_reason.updated'],
  webhook: ['webhook.created', 'webhook.updated'],
  apiToken: ['api_token.created'],
  customReport: ['custom_report.created', 'custom_report.updated', 'custom_report.deleted'],
  boardAutomation: [
    'board.automation_created',
    'board.automation_updated',
    'board.automation_deleted',
  ],
  holiday: ['company.holiday_added', 'company.holiday_updated', 'company.holiday_removed'],
};

/** The name an event gives its thing: the new one, or the one it had when it went. */
const nameInPayload = sql<
  string | null
>`coalesce(${events.payload} #>> '{after,name}', ${events.payload} #>> '{before,name}')`;

/** The ids asked for, by kind, each once. */
function idsByKind(references: NameReference[]): Map<NameKind, string[]> {
  const byKind = new Map<NameKind, Set<string>>();
  for (const { kind, id } of references) {
    const ids = byKind.get(kind) ?? new Set<string>();
    ids.add(id);
    byKind.set(kind, ids);
  }
  return new Map([...byKind].map(([kind, ids]) => [kind, [...ids]]));
}

async function currentNames(
  db: Db,
  companyId: string,
  kind: NameKind,
  ids: string[],
): Promise<Map<string, string>> {
  const { table, id, name, companyId: company } = NAME_TABLES[kind];
  const rows = await db
    .select({ id: sql<string>`${id}`, name: sql<string>`${name}` })
    .from(table)
    .where(and(eq(company, companyId), inArray(id, ids)));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * The names gone things last had, from their events, newest first. `entityIds` are the entities
 * of the page's events: a stage, rule or holiday is found among their events, through
 * `events_entity_seq_idx`, never by reading every event of the company.
 */
async function lastNamesInEvents(
  db: Db,
  companyId: string,
  kind: NameKind,
  ids: string[],
  entityIds: string[],
): Promise<Map<string, string>> {
  const payloadKey = NAMED_IN_PAYLOAD[kind];
  const thingId: SQL<string> =
    payloadKey === undefined
      ? sql<string>`${events.entityId}`
      : sql<string>`${events.payload} ->> ${payloadKey}`;
  const scope: SQL =
    payloadKey === undefined
      ? inArray(events.entityId, ids)
      : and(inArray(events.entityId, entityIds), inArray(thingId, ids))!;
  const rows = await db
    .select({ id: thingId, name: nameInPayload })
    .from(events)
    .where(
      and(
        eq(events.companyId, companyId),
        inArray(events.type, [...NAMING_EVENTS[kind]]),
        scope,
        isNotNull(nameInPayload),
      ),
    )
    .orderBy(desc(events.seq));
  const names = new Map<string, string>();
  for (const row of rows) {
    if (row.name !== null && !names.has(row.id)) names.set(row.id, row.name);
  }
  return names;
}

/**
 * Every name the references ask for, as a lookup for the sentences. `entityIds`: the entities of
 * the page's events, where gone stages, rules and holidays are looked for.
 */
export async function lookUpNames(
  db: Db,
  companyId: string,
  references: NameReference[],
  entityIds: string[],
): Promise<NameLookup> {
  const found = new Map<NameKind, Map<string, string>>();
  for (const [kind, ids] of idsByKind(references)) {
    const names = await currentNames(db, companyId, kind, ids);
    const gone = ids.filter((id) => !names.has(id));
    if (gone.length > 0) {
      const lastNames = await lastNamesInEvents(db, companyId, kind, gone, entityIds);
      for (const [id, name] of lastNames) names.set(id, name);
    }
    found.set(kind, names);
  }
  return { name: (kind, id) => found.get(kind)?.get(id) ?? null };
}
