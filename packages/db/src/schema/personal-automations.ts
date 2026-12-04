// Personal automations: a person's own rules (when, optional conditions, ordered actions) and the
// log of every run (docs/superpowers/plans/2026-12-03-automations-batch-1.md).
import {
  personalAutomationActionKinds,
  personalAutomationActorScopes,
  personalAutomationAssigneeConditions,
  personalAutomationDeliveryConditions,
  personalAutomationRunOutcomes,
  personalAutomationSkipReasons,
  personalAutomationTagPresences,
  personalAutomationTriggers,
  personalAutomationUrgencyConditions,
} from '@rr/shared';
import {
  boolean,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  unique,
} from 'drizzle-orm/pg-core';
import { at, ciVarchar, id, timestamps, ulid } from './columns.js';
import { companyId, users } from './org.js';
import { boards, boardStages } from './boards.js';
import { projects } from './clients.js';
import { tasks, taskTypes } from './tasks.js';
import { tags } from './tags.js';

export const personalAutomationsTriggerEnum = pgEnum(
  'personal_automations_trigger',
  personalAutomationTriggers,
);
export const personalAutomationsActorScopeEnum = pgEnum(
  'personal_automations_actor_scope',
  personalAutomationActorScopes,
);
export const personalAutomationsTagPresenceEnum = pgEnum(
  'personal_automations_tag_presence',
  personalAutomationTagPresences,
);
export const personalAutomationsUrgencyConditionEnum = pgEnum(
  'personal_automations_urgency_condition',
  personalAutomationUrgencyConditions,
);
export const personalAutomationsAssigneeConditionEnum = pgEnum(
  'personal_automations_assignee_condition',
  personalAutomationAssigneeConditions,
);
export const personalAutomationsDeliveryConditionEnum = pgEnum(
  'personal_automations_delivery_condition',
  personalAutomationDeliveryConditions,
);
export const personalAutomationActionsKindEnum = pgEnum(
  'personal_automation_actions_kind',
  personalAutomationActionKinds,
);
export const personalAutomationRunsOutcomeEnum = pgEnum(
  'personal_automation_runs_outcome',
  personalAutomationRunOutcomes,
);
export const personalAutomationRunsSkipReasonEnum = pgEnum(
  'personal_automation_runs_skip_reason',
  personalAutomationSkipReasons,
);

export const personalAutomations = pgTable(
  'personal_automations',
  {
    id: id(),
    companyId: companyId(),
    userId: ulid('user_id')
      .notNull()
      .references(() => users.id),
    name: ciVarchar('name', { length: 120 }).notNull(),
    description: ciVarchar('description', { length: 1000 }).notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    trigger: personalAutomationsTriggerEnum('trigger').notNull(),
    /** Whose action starts the rule: the owner's (`me`), someone else's, or anybody's. */
    actorScope: personalAutomationsActorScopeEnum('actor_scope').notNull().default('me'),
    /** The column of a `task_moved_to_stage` rule. Removing the column removes the rule. */
    triggerStageId: ulid('trigger_stage_id').references(() => boardStages.id, {
      onDelete: 'cascade',
    }),
    // Conditions: null means any. A removed board or column removes the rule rather than widening
    // it to every task.
    boardId: ulid('board_id').references(() => boards.id, { onDelete: 'cascade' }),
    projectId: ulid('project_id').references(() => projects.id),
    taskTypeId: ulid('task_type_id').references(() => taskTypes.id),
    stageId: ulid('stage_id').references(() => boardStages.id, { onDelete: 'cascade' }),
    tagId: ulid('tag_id').references(() => tags.id),
    /** With `tag_id`: whether the task must have the tag or lack it. */
    tagPresence: personalAutomationsTagPresenceEnum('tag_presence'),
    urgencyCondition: personalAutomationsUrgencyConditionEnum('urgency_condition'),
    assigneeCondition: personalAutomationsAssigneeConditionEnum('assignee_condition'),
    deliveryCondition: personalAutomationsDeliveryConditionEnum('delivery_condition'),
    ...timestamps(),
  },
  (table) => [
    index('personal_automations_owner_trigger_idx').on(
      table.companyId,
      table.userId,
      table.isEnabled,
      table.trigger,
    ),
    // The worker looks rules up by trigger across the company (someone else's action).
    index('personal_automations_trigger_idx').on(table.companyId, table.trigger, table.isEnabled),
    index('personal_automations_trigger_stage_id_idx').on(table.triggerStageId),
    index('personal_automations_stage_id_idx').on(table.stageId),
    index('personal_automations_tag_id_idx').on(table.tagId),
  ],
);

export const personalAutomationActions = pgTable(
  'personal_automation_actions',
  {
    id: id(),
    automationId: ulid('automation_id').notNull(),
    position: integer('position').notNull(),
    kind: personalAutomationActionsKindEnum('kind').notNull(),
    /** `move_to_stage`: the column. A removed column leaves the action with nothing to do. */
    stageId: ulid('stage_id').references(() => boardStages.id, { onDelete: 'set null' }),
    /** `assign` and `unassign`: the person. */
    userId: ulid('user_id').references(() => users.id),
    /** `set_due_date`: calendar days after the trigger. */
    dayCount: integer('day_count'),
    /** `add_comment`: the comment's text. */
    commentBody: ciVarchar('comment_body', { length: 2000 }),
  },
  (table) => [
    unique('personal_automation_actions_position_unique').on(table.automationId, table.position),
    foreignKey({
      columns: [table.automationId],
      foreignColumns: [personalAutomations.id],
      name: 'personal_actions_automation_fk',
    }).onDelete('cascade'),
    index('personal_automation_actions_stage_id_idx').on(table.stageId),
    index('personal_automation_actions_user_id_idx').on(table.userId),
  ],
);

export const personalAutomationActionTags = pgTable(
  'personal_automation_action_tags',
  {
    actionId: ulid('action_id').notNull(),
    tagId: ulid('tag_id')
      .notNull()
      .references(() => tags.id),
  },
  (table) => [
    primaryKey({ columns: [table.actionId, table.tagId] }),
    foreignKey({
      columns: [table.actionId],
      foreignColumns: [personalAutomationActions.id],
      name: 'personal_action_tags_action_fk',
    }).onDelete('cascade'),
  ],
);

/**
 * One row per time a rule ran for a task: what came of it and, when an action could not act, the
 * first reason. Unique per rule, trigger event and task, so an event the worker sees twice runs
 * the rule once. Written by `personalAutomations.apply` with its `personal_automation.ran` event.
 */
export const personalAutomationRuns = pgTable(
  'personal_automation_runs',
  {
    id: id(),
    companyId: companyId(),
    automationId: ulid('automation_id')
      .notNull()
      .references(() => personalAutomations.id, { onDelete: 'cascade' }),
    taskId: ulid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    /** The event that started it (no foreign key: `events` stays free of references). */
    triggerEventId: ulid('trigger_event_id').notNull(),
    outcome: personalAutomationRunsOutcomeEnum('outcome').notNull(),
    skipReason: personalAutomationRunsSkipReasonEnum('skip_reason'),
    skippedActionCount: integer('skipped_action_count').notNull(),
    ranAt: at('ran_at').notNull(),
  },
  (table) => [
    unique('personal_automation_runs_once_unique').on(
      table.automationId,
      table.triggerEventId,
      table.taskId,
    ),
    index('personal_automation_runs_automation_ran_idx').on(table.automationId, table.ranAt),
    index('personal_automation_runs_task_id_idx').on(table.taskId),
  ],
);
