import { ciVarchar as varchar } from './columns.js';
// Board column rules ("Regras de colunas", user request 2026-11-29): what a task needs before it
// may enter a column of the board, such as "an attachment .sql" to enter Entregue. A rule is one
// row here, its extensions are rows of `required_attachment_extensions` and, when it is for some
// task types only, those types are rows of `board_column_rule_task_types`. The move commands read
// them (apps/api/src/commands/column-rules.ts). What goes with what: a rule goes with its board
// and its column; its extensions and types go with the rule.
import { columnRuleRequirementKinds } from '@rr/shared';
import { boolean, index, pgEnum, pgTable, primaryKey } from 'drizzle-orm/pg-core';
import { boards, boardStages } from './boards.js';
import { id, timestamps, ulid } from './columns.js';
import { companyId } from './org.js';
import { taskTypes } from './tasks.js';

export const boardColumnRulesRequirementEnum = pgEnum(
  'board_column_rules_requirement',
  columnRuleRequirementKinds,
);

export const boardColumnRules = pgTable(
  'board_column_rules',
  {
    id: id(),
    companyId: companyId(),
    boardId: ulid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    /** The column a task must meet the rule to enter. */
    stageId: ulid('stage_id')
      .notNull()
      .references(() => boardStages.id, { onDelete: 'cascade' }),
    /**
     * What the task needs. `attachment_extension`: a file whose name ends in one of the rule's
     * `required_attachment_extensions`. More kinds come later (an estimate, a comment).
     */
    requirement: boardColumnRulesRequirementEnum('requirement').notNull(),
    /** Literal visible description text, matched without regard to case; null for file rules. */
    requiredText: varchar('required_text', { length: 255 }),
    /** For every task type (and tasks with none); otherwise only `board_column_rule_task_types`. */
    isForEveryTaskType: boolean('is_for_every_task_type').notNull().default(true),
    ...timestamps(),
  },
  (t) => [index('board_column_rules_board_stage_idx').on(t.boardId, t.stageId)],
);

/** The extensions an `attachment_extension` rule accepts, as ".sql": any one of them meets it. */
export const requiredAttachmentExtensions = pgTable(
  'required_attachment_extensions',
  {
    ruleId: ulid('rule_id')
      .notNull()
      .references(() => boardColumnRules.id, { onDelete: 'cascade' }),
    /** Lower case with its dot, ".sql"; a file name is compared without regard to case. */
    extension: varchar('extension', { length: 17 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.extension] })],
);

/** The task types a rule is for, when it is not for every type. */
export const boardColumnRuleTaskTypes = pgTable(
  'board_column_rule_task_types',
  {
    ruleId: ulid('rule_id')
      .notNull()
      .references(() => boardColumnRules.id, { onDelete: 'cascade' }),
    taskTypeId: ulid('task_type_id')
      .notNull()
      .references(() => taskTypes.id),
  },
  (t) => [
    primaryKey({ columns: [t.ruleId, t.taskTypeId] }),
    index('board_column_rule_task_types_type_idx').on(t.taskTypeId),
  ],
);
