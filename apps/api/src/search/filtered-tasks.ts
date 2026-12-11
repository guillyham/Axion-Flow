// The tasks a history question's filters point to, newest first: named people, boards, projects,
// clients and task types, a status, a period and the topics' words (topic-condition.ts). A person
// "did" a task when they are assigned to it or logged time on it; time counts only where the actor
// may see it (visibility.ts), so the filter never reveals hidden work. The condition itself is
// exported so counts and hours cover every such task, not only the newest an answer reads.
import {
  boardStages,
  projects,
  taskAssignees,
  tasks,
  timeEntries,
  visibleTasks,
  visibleTimeEntryIds,
  type Db,
} from '@rr/db';
import type { Actor } from '@rr/shared';
import { and, desc, eq, exists, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { QuestionFilters } from './question-filters.js';
import type { Period, TaskStatus } from './question-scope.js';
import { namesTopic } from './topic-condition.js';

/** Enough for any list answer and its topic check; the count still covers every task. */
export const FILTERED_TASKS_MAX = 200;

const idsOf = (things: { id: string }[]) => things.map((thing) => thing.id);

function doneByPeople(db: Db, actor: Actor, peopleIds: string[]): SQL | undefined {
  const isAssigned = exists(
    db
      .select({ taskId: taskAssignees.taskId })
      .from(taskAssignees)
      .where(and(eq(taskAssignees.taskId, tasks.id), inArray(taskAssignees.userId, peopleIds))),
  );
  const loggedTime = exists(
    db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.taskId, tasks.id),
          inArray(timeEntries.userId, peopleIds),
          inArray(timeEntries.id, visibleTimeEntryIds(db, actor)),
        ),
      ),
  );
  return or(isAssigned, loggedTime);
}

/** Whether the task's current stage is a delivery: a done stage that is not an abort. */
function isDelivered(db: Db): SQL {
  return exists(
    db
      .select({ id: boardStages.id })
      .from(boardStages)
      .where(
        and(
          eq(boardStages.id, tasks.stageId),
          eq(boardStages.timeBehaviour, 'done'),
          eq(boardStages.isAborted, false),
        ),
      ),
  );
}

function isInStage(db: Db, condition: SQL): SQL {
  return exists(
    db
      .select({ id: boardStages.id })
      .from(boardStages)
      .where(and(eq(boardStages.id, tasks.stageId), condition)),
  );
}

function statusCondition(db: Db, status: TaskStatus, now: Date): SQL | undefined {
  const isOpen = isInStage(
    db,
    sql`${boardStages.timeBehaviour} <> 'done' and not ${boardStages.isAborted}`,
  );
  if (status === 'delivered') return isDelivered(db);
  if (status === 'open') return isOpen;
  if (status === 'late') return and(isOpen, lt(tasks.desiredDueAt, now));
  return isInStage(
    db,
    sql`${boardStages.timeBehaviour} = 'counting' and not ${boardStages.isAborted}`,
  );
}

/**
 * The day a task counts for in a period and in "newest first": its delivery when it is
 * delivered (the imported Runrun.it close, else when it entered its done column), otherwise its
 * start or creation. Native delivery dates live in events, too costly to read for a filter.
 */
function taskDate(db: Db): SQL {
  return sql`case when ${isDelivered(db)}
    then coalesce(${tasks.runrunitClosedAt}, ${tasks.enteredStageAt}, ${tasks.createdAt})
    else coalesce(${tasks.runrunitStartedAt}, ${tasks.createdAt}) end`;
}

/** A task worked on in the period: visible time logged on one of its days. */
function loggedTimeIn(db: Db, actor: Actor, period: Period): SQL {
  return exists(
    db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.taskId, tasks.id),
          sql`${timeEntries.workedOn} between ${period.from} and ${period.to}`,
          inArray(timeEntries.id, visibleTimeEntryIds(db, actor)),
        ),
      ),
  );
}

export type FilterContext = {
  timeZone: string;
  now: Date;
  /**
   * What a period dates: the task (delivered or started in it), or, for hours questions, the time
   * logged on it (worked on in it; time-totals.ts adds up only those days).
   */
  periodDates: 'task' | 'time';
};

/**
 * The visible tasks the filters and topics point to, as one condition over `tasks`. Each topic
 * layer must be named (topic-layers.ts): a follow-up's tasks still name the earlier topic.
 */
export function filteredTasksCondition(
  db: Db,
  actor: Actor,
  filters: QuestionFilters,
  topicLayers: string[][],
  context: FilterContext,
): SQL {
  const peopleIds = idsOf(filters.people);
  const clientIds = idsOf(filters.clients);
  const { period, status } = filters;
  const isNarrowed = [filters.boards, filters.projects, clientIds, peopleIds].some(
    (chosen) => chosen.length > 0,
  );
  const lookup = isNarrowed ? 'each' : 'index';
  const clientProjects = db
    .select({ id: projects.id })
    .from(projects)
    .where(inArray(projects.clientId, clientIds));
  const localDay = sql`(${taskDate(db)} at time zone ${context.timeZone})::date`;
  const inPeriod = (period: Period) =>
    context.periodDates === 'time'
      ? loggedTimeIn(db, actor, period)
      : sql`${localDay} between ${period.from}::date and ${period.to}::date`;
  return and(
    visibleTasks(db, actor),
    filters.boards.length ? inArray(tasks.boardId, idsOf(filters.boards)) : undefined,
    filters.projects.length ? inArray(tasks.projectId, idsOf(filters.projects)) : undefined,
    clientIds.length ? inArray(tasks.projectId, clientProjects) : undefined,
    filters.types.length ? inArray(tasks.typeId, idsOf(filters.types)) : undefined,
    peopleIds.length ? doneByPeople(db, actor, peopleIds) : undefined,
    status ? statusCondition(db, status, context.now) : undefined,
    period ? inPeriod(period) : undefined,
    ...topicLayers.map((words) => namesTopic(words, lookup)),
  )!;
}

/**
 * The visible tasks a search answer counts exactly: every one naming the topic words, or the one
 * task a question asks for by number. Tasks found only by meaning have no exact count, so they are
 * never here (ask-answer.ts reports them apart); the ranked search window never feeds it either.
 */
export function topicTasksCondition(
  db: Db,
  actor: Actor,
  topic: { words: string[] } | { taskNumber: number },
): SQL {
  const matches =
    'taskNumber' in topic ? eq(tasks.number, topic.taskNumber) : namesTopic(topic.words, 'index');
  return and(visibleTasks(db, actor), matches ?? sql`false`)!;
}

export async function countTasks(db: Db, condition: SQL): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(tasks)
    .where(condition);
  return row?.count ?? 0;
}

/** The newest `FILTERED_TASKS_MAX` of those tasks, and how many there are in all. */
export async function filteredTaskNumbers(
  db: Db,
  condition: SQL,
): Promise<{ numbers: number[]; total: number }> {
  const rows = await db
    .select({ number: tasks.number, total: sql<number>`count(*) over ()`.mapWith(Number) })
    .from(tasks)
    .where(condition)
    .orderBy(desc(taskDate(db)), desc(tasks.number))
    .limit(FILTERED_TASKS_MAX);
  return { numbers: rows.map((row) => row.number), total: rows[0]?.total ?? 0 };
}
