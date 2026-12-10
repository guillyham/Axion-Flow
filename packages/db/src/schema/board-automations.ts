// Board automations, "Criar em outro quadro" (docs/design/automations/cross-board-chain.md): a
// board's rules that create a task on another board when a task enters one of its columns, the log
// of every run, and the hours planning agreed per type on the source task (Planejamento).
import {
  boardAutomationMissingEstimatePolicies,
  boardAutomationRunOutcomes,
  boardAutomationSkipReasons,
  boardAutomationTargetModes,
} from '@rr/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  unique,
} from 'drizzle-orm/pg-core';
import { boards, boardStages } from './boards.js';
import { projects } from './clients.js';
import { at, ciVarchar, id, timestamps, ulid } from './columns.js';
import { companyId, users } from './org.js';
import { tasks, taskTypes } from './tasks.js';

export const boardAutomationsTargetModeEnum = pgEnum(
  'board_automations_target_mode',
  boardAutomationTargetModes,
);
export const boardAutomationsMissingEstimatePolicyEnum = pgEnum(
  'board_automations_missing_estimate_policy',
  boardAutomationMissingEstimatePolicies,
);
export const boardAutomationRunsOutcomeEnum = pgEnum(
  'board_automation_runs_outcome',
  boardAutomationRunOutcomes,
);
export const boardAutomationRunsSkipReasonEnum = pgEnum(
  'board_automation_runs_skip_reason',
  boardAutomationSkipReasons,
);

export const boardAutomations = pgTable(
  'board_automations',
  {
    id: id(),
    companyId: companyId(),
    /** The board the rule belongs to and watches. Removing the board removes its rules. */
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    name: ciVarchar('name', { length: 120 }).notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    /** Quando: the column a task enters. Removing the column removes the rule. */
    triggerStageId: ulid('trigger_stage_id')
      .notNull()
      .references(() => boardStages.id, { onDelete: 'cascade' }),
    /** Se: only tasks of this type; null for any type. */
    taskTypeId: ulid('task_type_id').references(() => taskTypes.id),
    targetMode: boardAutomationsTargetModeEnum('target_mode').notNull(),
    /** `current_sprint`: the start of the target boards' names ("Sprint"). */
    targetNameStem: ciVarchar('target_name_stem', { length: 120 }),
    /** `fixed_board`: the board. Removed with it, so the rule then has nowhere to create. */
    targetBoardId: ulid('target_board_id').references(() => boards.id, { onDelete: 'set null' }),
    /** The type of the task created on the target board. */
    createdTypeId: ulid('created_type_id')
      .notNull()
      .references(() => taskTypes.id),
    missingEstimatePolicy: boardAutomationsMissingEstimatePolicyEnum('missing_estimate_policy')
      .notNull()
      .default('create_and_warn'),
    /** Who last saved the rule: it runs with their permissions, checked at every run. */
    savedBy: ulid('saved_by')
      .notNull()
      .references(() => users.id),
    ...timestamps(),
  },
  (table) => [
    // The worker looks rules up by the column a task entered.
    index('board_automations_trigger_stage_idx').on(table.triggerStageId, table.isEnabled),
    index('board_automations_board_id_idx').on(table.boardId),
    index('board_automations_target_board_id_idx').on(table.targetBoardId),
    check(
      'board_automations_current_sprint_stem_check',
      sql`${table.targetMode} <> 'current_sprint' OR ${table.targetNameStem} IS NOT NULL`,
    ),
  ],
);

/**
 * One row per time a rule ran for a task: what it created, or why it created nothing. Unique per
 * rule, trigger event and task, so an event the worker sees twice runs the rule once. Written by
 * `boardAutomations.apply` with its `board_automation.ran` event.
 */
export const boardAutomationRuns = pgTable(
  'board_automation_runs',
  {
    id: id(),
    companyId: companyId(),
    automationId: ulid('automation_id')
      .notNull()
      .references(() => boardAutomations.id, { onDelete: 'cascade' }),
    /** The task that entered the column. */
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    /** The event that started it (no foreign key: `events` stays free of references). */
    triggerEventId: ulid('trigger_event_id').notNull(),
    outcome: boardAutomationRunsOutcomeEnum('outcome').notNull(),
    /** Why nothing was created; `missing_estimate` also when created without some hours. */
    skipReason: boardAutomationRunsSkipReasonEnum('skip_reason'),
    createdTaskId: ulid('created_task_id').references(() => tasks.id, { onDelete: 'set null' }),
    targetBoardId: ulid('target_board_id').references(() => boards.id, { onDelete: 'set null' }),
    /** How many of the tasks to create had no hours in Planejamento. */
    missingEstimateCount: integer('missing_estimate_count').notNull().default(0),
    ranAt: at('ran_at').notNull(),
  },
  (table) => [
    unique('board_automation_runs_once_unique').on(
      table.automationId,
      table.triggerEventId,
      table.taskId,
    ),
    index('board_automation_runs_automation_ran_idx').on(table.automationId, table.ranAt),
    index('board_automation_runs_task_id_idx').on(table.taskId),
    index('board_automation_runs_created_task_id_idx').on(table.createdTaskId),
    index('board_automation_runs_target_board_id_idx').on(table.targetBoardId),
  ],
);

/**
 * Planejamento: what planning agreed for a task still to be created from this one, one row per type
 * of that task (cross-board-chain.md §1): its hours, the person who will do it, or both. Keyed by
 * type, not by board or step, so the plan still applies when the current sprint changes before
 * delivery. A row with neither is deleted. `set_by`/`set_at` are the last change to either
 * ("Combinado em 03/12 por Felipe"). Changed by `tasks.setPlannedEstimate`
 * (`task.planned_estimate_set`) and `tasks.setPlannedAssignee` (`task.planned_assignee_set`).
 */
export const taskPlannedEstimates = pgTable(
  'task_planned_estimates',
  {
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    taskTypeId: ulid('task_type_id')
      .notNull()
      .references(() => taskTypes.id),
    /** Null when planning gave the step a person but no hours yet. */
    estimateMinutes: integer('estimate_minutes'),
    /**
     * Who planning picked to do it (owner, 2026-12-03): someone who may be assigned on the board the
     * rule creates on, never a bot. The rule assigns them when it creates the task.
     */
    plannedAssigneeId: ulid('planned_assignee_id').references(() => users.id),
    /**
     * Contínua (owner, 2026-12-10): the task is created as Contínua, with no hours and no time limit,
     * instead of with planned hours; never both. It is not missing an estimate.
     */
    isOngoing: boolean('is_ongoing').notNull().default(false),
    setBy: ulid('set_by')
      .notNull()
      .references(() => users.id),
    setAt: at('set_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.taskTypeId] }),
    index('task_planned_estimates_task_type_id_idx').on(table.taskTypeId),
    index('task_planned_estimates_planned_assignee_id_idx').on(table.plannedAssigneeId),
    check('task_planned_estimates_minutes_check', sql`${table.estimateMinutes} > 0`),
    check(
      'task_planned_estimates_has_plan_check',
      sql`${table.estimateMinutes} IS NOT NULL OR ${table.plannedAssigneeId} IS NOT NULL OR ${table.isOngoing}`,
    ),
    check(
      'task_planned_estimates_ongoing_without_estimate_check',
      sql`NOT (${table.isOngoing} AND ${table.estimateMinutes} IS NOT NULL)`,
    ),
  ],
);

/**
 * The steps a board rule creates from this one task, when they were changed on the task (owner,
 * 2026-12-10: remove, add and move steps per task, the rule and the target board's chain staying as
 * they are). One row per task the rule will create, in order: position 0 is the rule's own task, the
 * others its chain steps. No rows: the rule's task and the target board's chain for its type, as
 * they are on the day. Once the rule has created its task the rows no longer change. Removing the
 * rule removes them. Changed by `tasks.setPlannedSteps` (`task.planned_steps_set`).
 */
export const taskPlannedSteps = pgTable(
  'task_planned_steps',
  {
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    automationId: ulid('automation_id')
      .notNull()
      .references(() => boardAutomations.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    taskTypeId: ulid('task_type_id')
      .notNull()
      .references(() => taskTypes.id),
    setBy: ulid('set_by')
      .notNull()
      .references(() => users.id),
    setAt: at('set_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.automationId, table.position] }),
    unique('task_planned_steps_type_unique').on(table.taskId, table.automationId, table.taskTypeId),
    index('task_planned_steps_automation_id_idx').on(table.automationId),
    index('task_planned_steps_task_type_id_idx').on(table.taskTypeId),
    index('task_planned_steps_company_id_idx').on(table.companyId),
    check('task_planned_steps_position_check', sql`${table.position} >= 0`),
  ],
);

/**
 * Planejamento's board: where a board rule creates its task for this one task, chosen on the task
 * instead of the rule's own target (owner request 2026-12-03: the rule picks the board, the task
 * may change it when needed). One row per task and rule; no row means the rule's target. Removing
 * the rule or the chosen board removes the choice, and the rule's target applies again. Changed
 * by `tasks.setPlannedTarget` (`task.planned_target_set`).
 */
export const taskPlannedTargets = pgTable(
  'task_planned_targets',
  {
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    automationId: ulid('automation_id')
      .notNull()
      .references(() => boardAutomations.id, { onDelete: 'cascade' }),
    targetBoardId: ulid('target_board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    setBy: ulid('set_by')
      .notNull()
      .references(() => users.id),
    setAt: at('set_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.automationId] }),
    index('task_planned_targets_automation_id_idx').on(table.automationId),
    index('task_planned_targets_target_board_id_idx').on(table.targetBoardId),
  ],
);

/**
 * Planejamento's project: the project the task a board rule creates from this one goes into,
 * chosen on the task (owner request 2026-12-06: the Especificação task lives in one project, its
 * Dev work in another). One row per task and rule; no row means the source task's own project.
 * Once the rule has created its task the row no longer changes. Removing the rule or the project
 * removes the choice. Changed by `tasks.setPlannedProject` (`task.planned_project_set`).
 */
export const taskPlannedProjects = pgTable(
  'task_planned_projects',
  {
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    automationId: ulid('automation_id')
      .notNull()
      .references(() => boardAutomations.id, { onDelete: 'cascade' }),
    projectId: ulid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    setBy: ulid('set_by')
      .notNull()
      .references(() => users.id),
    setAt: at('set_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.automationId] }),
    index('task_planned_projects_automation_id_idx').on(table.automationId),
    index('task_planned_projects_project_id_idx').on(table.projectId),
  ],
);

/**
 * The planned title of the task a board rule creates from this one, written on the task in
 * Tarefas encadeadas (owner request 2026-12-08: a specification titled "[ESPECIFICAR] Tratar RG…"
 * makes a sprint task without the prefix). One row per task and rule; no row means the source
 * task's own title. Once the rule has created its task the row no longer changes. Removing the
 * rule removes it. Changed by `tasks.setPlannedTitle` (`task.planned_title_set`).
 */
export const taskPlannedTitles = pgTable(
  'task_planned_titles',
  {
    companyId: companyId(),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    automationId: ulid('automation_id')
      .notNull()
      .references(() => boardAutomations.id, { onDelete: 'cascade' }),
    title: ciVarchar('title', { length: 500 }).notNull(),
    setBy: ulid('set_by')
      .notNull()
      .references(() => users.id),
    setAt: at('set_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.automationId] }),
    index('task_planned_titles_automation_id_idx').on(table.automationId),
  ],
);
