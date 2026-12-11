import { ciText as text, ciVarchar as varchar } from './columns.js';
// Task types, tasks and what belongs to a task: assignees, its chain, comments, attachments.
//
// What happens on delete (spec §28) is written into the foreign keys, so the database refuses
// or completes a delete even when it does not come through a command: what belongs only to a task
// is `ON DELETE CASCADE`; a link from another task is `ON DELETE SET NULL`; everything else
// (boards, stages, types, people) is the default `NO ACTION`, which refuses the delete.
import { sql } from 'drizzle-orm';
import { taskTypeWorkKinds, type ImageCommentAnchor } from '@rr/shared';
import {
  boolean,
  check,
  index,
  integer as int,
  jsonb as json,
  pgEnum,
  pgTable,
  primaryKey,
  type AnyPgColumn,
  unique,
} from 'drizzle-orm/pg-core';
import { boards, boardStages } from './boards.js';
import { projects } from './clients.js';
import { at, id, position, timestamps, ulid } from './columns.js';
import { companies, companyId, users } from './org.js';

export const taskTypesWorkKindEnum = pgEnum('task_types_work_kind', taskTypeWorkKinds);

export const taskTypes = pgTable(
  'task_types',
  {
    id: id(),
    companyId: companyId(),
    name: varchar('name', { length: 255 }).notNull(),
    /** The short form in follow-up titles (`[REVISÃO] 12 - …`); null when the type has none. */
    shortName: varchar('short_name', { length: 32 }),
    /** A CSS colour (`#7C3AED`) for the type's badge; null when the type has none. */
    color: varchar('color', { length: 32 }),
    /** Whether the type may be a follow-up in a chain (Revisão, Teste…). Not every type chains. */
    isChainable: boolean('is_chainable').notNull().default(false),
    /** Hidden in Runrun.it (`is_visible: false`): kept for the tasks that use it, not offered. */
    isHidden: boolean('is_hidden').notNull().default(false),
    /** Runrun.it's standard effort for a task of this type, in minutes; null when unknown. */
    standardEffortMinutes: int('standard_effort_minutes'),
    /** Runrun.it's default type for a new task. */
    isDefault: boolean('is_default').notNull().default(false),
    /**
     * Implementação, Revisão or Teste in the sprint's Capacidade; null is none. Test work is apart
     * from the sprint's hours (apps/api/src/capacity/capacity-groups.ts).
     */
    workKind: taskTypesWorkKindEnum('work_kind'),
    ...timestamps(),
  },
  (t) => [check('task_types_standard_effort_check', sql`${t.standardEffortMinutes} >= 0`)],
);

/**
 * Stored tsvector and folded-text columns have GIN/trigram indexes for global search.
 * Those generated columns and indexes are declared in the PostgreSQL baseline SQL.
 */
export const tasks = pgTable(
  'tasks',
  {
    id: id(),
    companyId: companyId(),
    /** The number people see (#123). Unique per company; the importer keeps the Runrun.it one. */
    number: int('number').notNull(),
    title: varchar('title', { length: 500 }).notNull(),
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id),
    stageId: ulid('stage_id')
      .notNull()
      .references(() => boardStages.id),
    projectId: ulid('project_id').references(() => projects.id),
    typeId: ulid('type_id').references(() => taskTypes.id),
    position: position('position').notNull(),
    /**
     * When the task entered the stage it is in: its creation, or its last move from another
     * stage. For a task in a done stage, when it was delivered (or aborted). Done columns list
     * the newest first, a page at a time (`tasks_stage_entered_idx`). The commands set it from
     * their clock; the database default covers rows written by hand.
     */
    enteredStageAt: at('entered_stage_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    desiredStartAt: at('desired_start_at'),
    desiredDueAt: at('desired_due_at'),
    /**
     * Runrun.it's own dates for an imported task (null for tasks made here): when work on it first
     * started there (`start_date`) and when Runrun.it closed it (`close_date`, delivered or
     * aborted). The import's events are dated when the import ran, so the sprint charts read
     * these instead (apps/api/src/charts/task-histories.ts).
     */
    runrunitStartedAt: at('runrunit_started_at'),
    runrunitClosedAt: at('runrunit_closed_at'),
    isUrgent: boolean('is_urgent').notNull().default(false),
    isClosed: boolean('is_closed').notNull().default(false),
    /** The user who created it; null when a non-user actor did (service token, importer, rule). */
    createdBy: ulid('created_by').references(() => users.id),
    /** Plain text with line breaks in delivery 1; the rich editor keeps the column later. */
    description: text('description'),
    /**
     * The task this one was made from ("Criar a partir desta"). Cleared when that task is deleted
     * (spec §28); its number stays in `created_from_task_number`.
     */
    createdFromTaskId: ulid('created_from_task_id').references((): AnyPgColumn => tasks.id, {
      onDelete: 'set null',
    }),
    /** The number of the task this one was made from, kept as plain text after it is deleted. */
    createdFromTaskNumber: int('created_from_task_number'),
    /**
     * For a follow-up task: the main task of its chain. Cleared when the main task is deleted
     * (spec §28): the follow-up is a task of its own from then on.
     */
    mainTaskId: ulid('main_task_id').references((): AnyPgColumn => tasks.id, {
      onDelete: 'set null',
    }),
    /** The most time the task should take, in minutes; null when nobody set one. */
    estimateMinutes: int('estimate_minutes'),
    /**
     * Runrun.it's "ongoing" task: it runs with no time limit, so it never has an estimate and
     * the task screen shows the time worked without a progress bar.
     */
    isOngoing: boolean('is_ongoing').notNull().default(false),
    /**
     * Whether delivering this main task makes its Tarefas encadeadas: offers its chain's next step,
     * and lets a "Criar em outro quadro" rule create its task and steps. Off keeps every step as it
     * was, so turning it on again loses nothing (owner, 2026-12-10). A follow-up task's chain
     * follows its main task's switch.
     */
    isChainEnabled: boolean('is_chain_enabled').notNull().default(true),
    /**
     * Whether this main task's chain follows its board's Tarefas seguintes rule for its type, so a
     * rule saved later reaches it (owner, 2026-12-11: "same behavior" as Criar em outro quadro).
     * False once the steps were changed on the task, came with it instead of from the rule, or its
     * creator turned "Seguir a automação" off: the task then keeps its own (chain-rule-follow.ts).
     */
    followsBoardChainRule: boolean('follows_board_chain_rule').notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    unique('tasks_company_number_unique').on(t.companyId, t.number),
    unique('tasks_stage_position_unique').on(t.stageId, t.position),
    // A column's page in its list order (position, then id in id's own collation), so the first
    // page reads only its rows (migration 0004).
    index('tasks_stage_order_idx').on(t.stageId, t.position, t.id),
    // A board's count per column is one GROUP BY on this index alone; company and id are here
    // because the visibility check names them (followed tasks).
    index('tasks_board_stage_idx').on(t.boardId, t.stageId, t.companyId, t.id),
    // A done column, newest delivered first, a page at a time.
    index('tasks_stage_entered_idx').on(t.stageId, t.enteredStageAt, t.id),
    // The open tasks of the people in Equipes (their counts, late and urgent ones, and estimates),
    // found by the open stages and read from this index alone: open tasks are spread over the
    // whole table, so reading their rows read most of it (migration 0011,
    // docs/reports/2026-12-09-teams-load.md). Company, board and id are here for the visibility
    // check.
    index('tasks_stage_work_idx').on(
      t.stageId,
      t.id,
      t.companyId,
      t.boardId,
      t.number,
      t.isUrgent,
      t.desiredDueAt,
      t.estimateMinutes,
    ),
    // Empresa's lists (Tarefas, the project and client totals) read every task of the company:
    // this index holds all they filter, sort and add up by, so they never read the rows.
    index('tasks_company_lists_idx').on(
      t.companyId,
      t.boardId,
      t.stageId,
      t.projectId,
      t.mainTaskId,
      t.number,
      t.isUrgent,
      t.estimateMinutes,
    ),
    // Todos os clientes and Todos os projetos add up the tasks of a page's projects: found by
    // project and read from this index alone, with the stage (done or not), the estimate, and what
    // the visibility check names. Their rows are scattered over the whole table: reading them read
    // 15,000 rows for a page of clients (migration 0012, docs/reports/2026-12-10-projects-load.md).
    // The id is here for each task's time and people.
    index('tasks_project_totals_idx').on(
      t.projectId,
      t.stageId,
      t.id,
      t.companyId,
      t.boardId,
      t.estimateMinutes,
    ),
    // Empresa › Tarefas (owner, 2026-12-10: slow to show its list). Its pages walk this index
    // newest first and stop after the page; its counts, its other orders and its filter choices
    // read it whole instead of the table, since it holds every column they filter, sort or
    // choose by, and the visibility check's board and id (migration 0013,
    // docs/reports/2026-12-10-tasks-list-load.md).
    index('tasks_company_table_idx').on(
      t.companyId,
      t.number,
      t.id,
      t.boardId,
      t.stageId,
      t.projectId,
      t.mainTaskId,
      t.createdBy,
      t.typeId,
      t.isUrgent,
      t.estimateMinutes,
    ),
    // Empresa › Tarefas by title: the first page in title order without sorting every title of
    // the company through the rr_ci collation. Number, id, board and stage are here so the
    // visibility check and the open / delivered filter skip the tasks a person does not see in
    // the index, without reading their rows.
    index('tasks_company_title_idx').on(t.companyId, t.title, t.number, t.id, t.boardId, t.stageId),
    // Eu's lists and badges want a person's open tasks out of years of delivered ones (owner,
    // 2026-12-09). These hold the stage beside the id and beside the creator, so PostgreSQL tells
    // open from delivered in the index and reads only the open rows from the table (migration
    // 0010; routes/eu-lists.explain.regression.test.ts).
    index('tasks_id_stage_idx').on(t.id, t.stageId),
    index('tasks_created_by_stage_idx').on(t.createdBy, t.stageId, t.id),
    check('tasks_number_check', sql`${t.number} > 0`),
    check('tasks_estimate_minutes_check', sql`${t.estimateMinutes} > 0`),
    check(
      'tasks_ongoing_without_estimate_check',
      sql`NOT (${t.isOngoing} AND ${t.estimateMinutes} IS NOT NULL)`,
    ),
  ],
);

/**
 * One row per deleted task (spec §28). The task row is gone, but its number stays taken, so
 * `tasks.create` and the importer never give it out again. The full snapshot is in the
 * `task.deleted` event; this keeps what the number check and reports need.
 */
export const deletedTasks = pgTable(
  'deleted_tasks',
  {
    /** The id the task had: the `entity_id` of its events. */
    taskId: ulid('task_id').primaryKey(),
    companyId: companyId(),
    number: int('number').notNull(),
    title: varchar('title', { length: 500 }).notNull(),
    deletedAt: at('deleted_at').notNull(),
  },
  (t) => [unique('deleted_tasks_company_number_unique').on(t.companyId, t.number)],
);

/** The people a task is assigned to, in order (`position` from 0). People only in delivery 1. */
export const taskAssignees = pgTable(
  'task_assignees',
  {
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    position: int('position').notNull(),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.userId] }),
    unique('task_assignees_task_position_unique').on(t.taskId, t.position),
    check('task_assignees_position_check', sql`${t.position} >= 0`),
    // A person's tasks (Eu › Tarefas para mim) from the index alone (migration 0010).
    index('task_assignees_user_task_idx').on(t.userId, t.taskId),
  ],
);

/**
 * Who follows a task (Seguidores): any active person of the company, whether or not they see the
 * task's board. Following lets them read the task (never its board; visibility.ts) and keeps it in
 * their Eu › Que sigo. `created_at` is when they started following. `can_edit`: the task's owner (its
 * creator, a board admin or a company admin) let this follower edit the task as if they were on its
 * board; they still cannot open the board itself.
 */
export const taskFollowers = pgTable(
  'task_followers',
  {
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    canEdit: boolean('can_edit').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.userId] }),
    // "The tasks this person follows": visibility and Que sigo start from the person.
    index('task_followers_user_id_idx').on(t.userId),
    // The same from the index alone, with the task ids (migration 0010).
    index('task_followers_user_task_idx').on(t.userId, t.taskId),
  ],
);

/**
 * A main task's chain of follow-ups (spec §22), in order (`position` from 0). Each chainable type
 * at most once. `created_task_id` is set once the follow-up task has been created, on request,
 * after the step before it was delivered; until then the item is pending.
 */
export const taskFollowups = pgTable(
  'task_followups',
  {
    id: id(),
    companyId: companyId(),
    /** The main task. Its chain goes with it when it is deleted. */
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    /**
     * Which round of the chain (spec §22): 1 is the chain the task got; a delivery after a reopen,
     * once the round's first follow-up exists, adds the same steps again as the next round.
     */
    round: int('round').notNull().default(1),
    position: int('position').notNull(),
    typeId: ulid('type_id')
      .notNull()
      .references(() => taskTypes.id),
    /** The most the follow-up should take; null is no limit. Warns, never blocks. */
    maxDurationMinutes: int('max_duration_minutes'),
    plannedTitle: varchar('planned_title', { length: 500 }),
    /**
     * Who the step's task goes to when it is created: the person Planejamento picked for this type
     * on the task a board rule created this chain from. Null: nobody, as any follow-up.
     */
    plannedAssigneeId: ulid('planned_assignee_id').references(() => users.id),
    /**
     * Contínua (owner, 2026-12-10): the step's task is created as Contínua, with no estimate, so
     * the step has no maximum duration.
     */
    isOngoing: boolean('is_ongoing').notNull().default(false),
    /** Cleared when that task is deleted (spec §28): the step is pending again. */
    createdTaskId: ulid('created_task_id').references(() => tasks.id, { onDelete: 'set null' }),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    unique('task_followups_task_round_position_unique').on(t.taskId, t.round, t.position),
    unique('task_followups_task_round_type_unique').on(t.taskId, t.round, t.typeId),
    unique('task_followups_created_task_unique').on(t.createdTaskId),
    index('task_followups_planned_assignee_id_idx').on(t.plannedAssigneeId),
    check('task_followups_round_check', sql`${t.round} >= 1`),
    check('task_followups_position_check', sql`${t.position} >= 0`),
    check('task_followups_max_duration_check', sql`${t.maxDurationMinutes} > 0`),
    check(
      'task_followups_ongoing_without_duration_check',
      sql`NOT (${t.isOngoing} AND ${t.maxDurationMinutes} IS NOT NULL)`,
    ),
  ],
);

/**
 * What people write on a task (spec §21). Deleted for good, with its files (spec §28).
 * `mentions`: the user ids the client sent as @ mentions, in order (Decision 5).
 * A comment copied to the main task of a chain (§22) is a second row on the main task with
 * `copy_of_comment_id` pointing to the original; each side is edited and deleted on its own.
 */
export const taskComments = pgTable(
  'task_comments',
  {
    id: id(),
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    authorId: ulid('author_id')
      .notNull()
      .references(() => users.id),
    /** Up to 20 000 characters; MEDIUMTEXT because TEXT (64 KiB) would not hold them in 4-byte UTF-8. */
    body: text('body').notNull(),
    mentions: json('mentions').$type<string[]>().notNull(),
    /** Snapshot of the image and normalized point; retained when the image is later deleted. */
    imageAnchor: json('image_anchor').$type<ImageCommentAnchor>(),
    /** Cleared when the original is deleted: the copy stays, on its own (spec §28). */
    copyOfCommentId: ulid('copy_of_comment_id').references((): AnyPgColumn => taskComments.id, {
      onDelete: 'set null',
    }),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    editedAt: at('edited_at'),
  },
  (t) => [index('task_comments_task_id_idx').on(t.taskId, t.id)],
);

/**
 * The last task number given out in a company. `tasks.create` locks this row to hand out the
 * next number, so two tasks created at once never get the same one. Nothing else refers to the
 * row, so holding it blocks only other task creations.
 */
export const taskCounters = pgTable(
  'task_counters',
  {
    companyId: ulid('company_id')
      .primaryKey()
      .references(() => companies.id),
    lastNumber: int('last_number').notNull(),
    ...timestamps(),
  },
  (t) => [check('task_counters_last_number_check', sql`${t.lastNumber} >= 0`)],
);

/**
 * Files on a task (spec §21): uploaded to the task itself (`comment_id` null) or sent with one of
 * its comments. The bytes live on disk under RR_FILES_DIR, in a file named `file_key` (a ULID,
 * never the person's file name). A copy (a comment copied to the main task, a cloned task) is a
 * new row with the same `file_key`. Deleting a row removes it for good (spec §28); the worker then
 * removes the bytes once no row uses the key any more.
 */
export const attachments = pgTable(
  'attachments',
  {
    id: id(),
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    commentId: ulid('comment_id').references(() => taskComments.id, { onDelete: 'cascade' }),
    fileKey: ulid('file_key').notNull(),
    /** The base name the person's browser sent, without control characters, at most 255 characters. */
    fileName: varchar('file_name', { length: 255 }).notNull(),
    contentType: varchar('content_type', { length: 255 }).notNull(),
    sizeBytes: int('size_bytes').notNull(),
    uploadedBy: ulid('uploaded_by')
      .notNull()
      .references(() => users.id),
    createdAt: at('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index('attachments_task_id_idx').on(t.taskId, t.id),
    index('attachments_comment_id_idx').on(t.commentId),
    // The worker and `pnpm db:check` look rows up by file.
    index('attachments_file_key_idx').on(t.fileKey),
    check('attachments_size_check', sql`${t.sizeBytes} >= 0`),
  ],
);
