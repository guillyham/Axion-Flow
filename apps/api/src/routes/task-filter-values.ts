// The distinct values behind the filter choices (task-filter-options.ts): which boards, people,
// projects, types, tags, columns and urgencies the matching tasks have, as ids.
//
// Each facet used to be its own `SELECT DISTINCT` over every matching task, ten scans of the same
// rows (1 s on a company of 80,000 tasks, 6-8 s on 800,000; docs/reports/2026-12-03-scale-simulation.md,
// F). Facets that share their conditions now share one look at the tasks:
//
// - Usually the matching tasks are read once into a CTE, and each facet takes its distinct values
//   from that.
// - When they are every task of the company (an administrator's lists, nothing filtered), each
//   candidate value (a few hundred boards, people, tags...) asks whether one task has it, through
//   the index on that column, and stops at the first: 374 ms → 70 ms for an administrator on 80,000
//   tasks (the scale report, the company-wide screens). For anyone who sees part of the company,
//   most candidates have no task the person sees, and asking them read more than the scan.
//
// Only a facet with its own selection, which it ignores, needs a look of its own.
import { tasks, type Db } from '@rr/db';
import { sql, type SQL } from 'drizzle-orm';

/** The facets whose values come from the matching tasks. */
export type FacetName =
  | 'boardIds'
  | 'creatorIds'
  | 'projectIds'
  | 'typeIds'
  | 'stageIds'
  | 'urgent'
  | 'assigneeIds'
  | 'followerIds'
  | 'tagIds'
  | 'clientProjectIds';

/** Each facet's values, as text (urgency as 'true' / 'false'). */
export type FacetValues = Record<FacetName, string[]>;

/**
 * A facet and the condition on `tasks` its values come from. `isEveryTask`: the condition holds
 * for every task of the company (an administrator, nothing filtered).
 */
export type FacetRequest = { facet: FacetName; condition: SQL | undefined; isEveryTask: boolean };

/**
 * The distinct values of one facet, read from the CTE `matching`. Ids are grouped through the "C"
 * collation: they are upper-case ULIDs, so it groups them as rr_ci does, without hashing each one
 * through ICU (3-6 times slower; docs/reports/2026-12-03-scale-simulation.md, A).
 */
function valuesOf(facet: FacetName): SQL {
  switch (facet) {
    case 'boardIds':
      return taskColumnValues('board_id');
    case 'creatorIds':
      return taskColumnValues('created_by');
    case 'projectIds':
    case 'clientProjectIds':
      return taskColumnValues('project_id');
    case 'typeIds':
      return taskColumnValues('type_id');
    case 'stageIds':
      return taskColumnValues('stage_id');
    case 'urgent':
      return sql`select distinct is_urgent::text from matching`;
    case 'assigneeIds':
      return linkedValues('task_assignees', 'user_id');
    case 'followerIds':
      return linkedValues('task_followers', 'user_id');
    case 'tagIds':
      return linkedValues('task_tags', 'tag_id');
  }
}

/** The values of a column of the matching tasks; a task without one adds no choice. */
function taskColumnValues(column: string): SQL {
  const value = sql.raw(column);
  return sql`select distinct ${value} collate "C" from matching where ${value} is not null`;
}

/**
 * The values of a table that links tasks to people or tags. Its `task_id` is matched to the
 * matching tasks through the "C" collation too: the ids are the very bytes of `tasks.id` (foreign
 * keys written by the commands), and a hash join through rr_ci cost 4 times as much.
 */
function linkedValues(table: string, column: string): SQL {
  const value = sql.raw(column);
  return sql`select distinct ${value} collate "C" from ${sql.raw(table)}
    where task_id collate "C" in (select id collate "C" from matching)`;
}

/**
 * The candidates of a task column (`candidates`, a catalogue table of the company) that some
 * matching task has in `column`. A LATERAL with LIMIT 1, not EXISTS: PostgreSQL turns an EXISTS
 * into a join against every matching task, the very read this avoids, where the LATERAL stays one
 * index lookup per candidate that stops at the first task.
 */
function columnCandidates(candidates: string, column: string, companyId: string, matching: SQL) {
  return sql`select candidate.id from ${sql.identifier(candidates)} as candidate
    cross join lateral (select 1 from ${tasks}
      where ${tasks}.${sql.identifier(column)} = candidate.id and ${matching} limit 1) as found
    where candidate.company_id = ${companyId}`;
}

/** The candidates that a table linking tasks to them (`link`, by `column`) links to some matching task. */
function linkedCandidates(
  candidates: string,
  link: string,
  column: string,
  companyId: string,
  matching: SQL,
) {
  return sql`select candidate.id from ${sql.identifier(candidates)} as candidate
    cross join lateral (select 1 from ${sql.identifier(link)} as link
      join ${tasks} on ${tasks.id} = link.task_id
      where link.${sql.identifier(column)} = candidate.id and ${matching} limit 1) as found
    where candidate.company_id = ${companyId}`;
}

/** The values of one facet that some matching task has, candidate by candidate. */
function candidateValuesOf(facet: FacetName, companyId: string, matching: SQL): SQL {
  switch (facet) {
    case 'boardIds':
      return columnCandidates('boards', 'board_id', companyId, matching);
    case 'stageIds':
      return columnCandidates('board_stages', 'stage_id', companyId, matching);
    case 'creatorIds':
      return columnCandidates('users', 'created_by', companyId, matching);
    case 'projectIds':
    case 'clientProjectIds':
      return columnCandidates('projects', 'project_id', companyId, matching);
    case 'typeIds':
      return columnCandidates('task_types', 'type_id', companyId, matching);
    case 'urgent':
      return sql`select urgency.value from (values (true), (false)) as urgency(value)
        cross join lateral (select 1 from ${tasks}
          where ${tasks.isUrgent} = urgency.value and ${matching} limit 1) as found`;
    case 'assigneeIds':
      return linkedCandidates('users', 'task_assignees', 'user_id', companyId, matching);
    case 'followerIds':
      return linkedCandidates('users', 'task_followers', 'user_id', companyId, matching);
    case 'tagIds':
      return linkedCandidates('tags', 'task_tags', 'tag_id', companyId, matching);
  }
}

/** Facet name and value rows, read with one statement, into each facet's values. */
async function readFacets(db: Db, statement: SQL, facets: FacetName[]) {
  const { rows } = await db.execute<{ facet: FacetName; value: string }>(statement);
  const values: Partial<FacetValues> = {};
  for (const facet of facets) values[facet] = [];
  for (const row of rows) values[row.facet]!.push(row.value);
  return values;
}

/** The values of facets over every task of the company, asking each candidate value. */
function valuesByCandidates(
  db: Db,
  companyId: string,
  condition: SQL | undefined,
  facets: FacetName[],
): Promise<Partial<FacetValues>> {
  const matching = condition ?? sql`true`;
  const perFacet = facets.map((facet) => {
    const values = candidateValuesOf(facet, companyId, matching);
    return sql`select ${facet}::text as facet, value::text from (${values}) as facet_values(value)`;
  });
  return readFacets(db, sql.join(perFacet, sql` union all `), facets);
}

/** The values of facets that share one condition, from one scan of the tasks matching it. */
function valuesFromMatchingTasks(
  db: Db,
  condition: SQL | undefined,
  facets: FacetName[],
): Promise<Partial<FacetValues>> {
  const matching = sql`select ${tasks.id} as id, ${tasks.boardId} as board_id,
    ${tasks.createdBy} as created_by, ${tasks.projectId} as project_id,
    ${tasks.typeId} as type_id, ${tasks.stageId} as stage_id, ${tasks.isUrgent} as is_urgent
    from ${tasks} where ${condition ?? sql`true`}`;
  const perFacet = facets.map(
    (facet) =>
      sql`select ${facet}::text as facet, value::text from (${valuesOf(facet)}) as facet_values(value)`,
  );
  return readFacets(
    db,
    sql`with matching as materialized (${matching}) ${sql.join(perFacet, sql` union all `)}`,
    facets,
  );
}

/**
 * The values of every facet asked for. Requests with the same condition object share a look at the
 * tasks, so the caller passes one object for all the facets that read the same tasks.
 */
export async function facetValues(
  db: Db,
  companyId: string,
  requests: FacetRequest[],
): Promise<FacetValues> {
  const byCondition = new Map<SQL | undefined, { facets: FacetName[]; isEveryTask: boolean }>();
  for (const { facet, condition, isEveryTask } of requests) {
    const shared = byCondition.get(condition) ?? { facets: [], isEveryTask };
    shared.facets.push(facet);
    byCondition.set(condition, shared);
  }
  const parts = await Promise.all(
    [...byCondition].map(([condition, { facets, isEveryTask }]) =>
      isEveryTask
        ? valuesByCandidates(db, companyId, condition, facets)
        : valuesFromMatchingTasks(db, condition, facets),
    ),
  );
  return Object.assign({}, ...parts) as FacetValues;
}
