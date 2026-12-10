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
//
// From the CTE, the people and tags linked to the matching tasks (assignees, followers, tags) are
// read in one pass over the three link tables against one hashed set of the matching ids, and the
// projects once for both Projeto and Cliente (docs/reports/2026-12-10-tasks-list-load.md).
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

/** The facets whose values are people or tags linked to the tasks, and the table linking them. */
const LINKS: Partial<Record<FacetName, { table: string; column: string }>> = {
  assigneeIds: { table: 'task_assignees', column: 'user_id' },
  followerIds: { table: 'task_followers', column: 'user_id' },
  tagIds: { table: 'task_tags', column: 'tag_id' },
};

/**
 * The distinct values of one facet of a task column, read from the CTE `matching`. Ids are grouped
 * through the "C" collation: they are upper-case ULIDs, so it groups them as rr_ci does, without
 * hashing each one through ICU (3-6 times slower; docs/reports/2026-12-03-scale-simulation.md, A).
 */
function columnValuesOf(facet: FacetName): SQL {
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
    case 'followerIds':
    case 'tagIds':
      throw new Error(`${facet} is linked to the tasks, not a column of theirs`);
  }
}

/** The facet whose values another one shares: the clients come from the projects' values. */
function valuesSourceOf(facet: FacetName): FacetName {
  return facet === 'clientProjectIds' ? 'projectIds' : facet;
}

/** The values of a column of the matching tasks; a task without one adds no choice. */
function taskColumnValues(column: string): SQL {
  const value = sql.raw(column);
  return sql`select distinct ${value} collate "C" from matching where ${value} is not null`;
}

/**
 * The values of the tables that link tasks to people or tags, for these facets, as (facet, value)
 * rows. The link tables are read together against one hashed set of the matching ids, instead of
 * building that set once per table. `task_id` is matched through the "C" collation: the ids are the
 * very bytes of `tasks.id` (foreign keys written by the commands), and a hash join through rr_ci
 * cost 4 times as much.
 */
function linkedValues(facets: FacetName[]): SQL {
  const links = facets.map((facet) => {
    const { table, column } = LINKS[facet]!;
    return sql`select ${facet}::text as facet, ${sql.raw(column)} collate "C" as value, task_id
      from ${sql.raw(table)}`;
  });
  return sql`select link.facet, link.value::text from (${sql.join(links, sql` union all `)}) as link
    where link.task_id collate "C" in (select id collate "C" from matching)
    group by link.facet, link.value`;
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
async function valuesFromMatchingTasks(
  db: Db,
  condition: SQL | undefined,
  facets: FacetName[],
): Promise<Partial<FacetValues>> {
  const matching = sql`select ${tasks.id} as id, ${tasks.boardId} as board_id,
    ${tasks.createdBy} as created_by, ${tasks.projectId} as project_id,
    ${tasks.typeId} as type_id, ${tasks.stageId} as stage_id, ${tasks.isUrgent} as is_urgent
    from ${tasks} where ${condition ?? sql`true`}`;
  const linked = facets.filter((facet) => LINKS[facet] !== undefined);
  const columnSources = [
    ...new Set(facets.filter((facet) => LINKS[facet] === undefined).map(valuesSourceOf)),
  ];
  const parts = columnSources.map(
    (facet) =>
      sql`select ${facet}::text as facet, value::text from (${columnValuesOf(facet)}) as facet_values(value)`,
  );
  if (linked.length > 0) parts.push(linkedValues(linked));
  const read = await readFacets(
    db,
    sql`with matching as materialized (${matching}) ${sql.join(parts, sql` union all `)}`,
    [...columnSources, ...linked],
  );
  // Only the facets asked for: another group may hold the projects under another condition.
  const values: Partial<FacetValues> = {};
  for (const facet of facets) values[facet] = read[valuesSourceOf(facet)];
  return values;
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
