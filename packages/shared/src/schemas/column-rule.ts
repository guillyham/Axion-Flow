// Board column rules ("Regras de colunas", user request 2026-11-29): what a task needs before it
// may enter a column of the board. A rule names the column, what it requires and the task types it
// is for (every type, or the ones chosen). Every rule of the target column that applies to the
// task's type must be met; the move commands check them on the server (apps/api/src/commands/
// column-rules.ts). Requirements cover attachment extensions and literal description text.
//
// Read with `GET /boards/:id/column-rules`, one rule created, changed or deleted at a time by
// whoever has Regras do quadro on the board (the Automações modal lists them with edit and delete
// icons).
import { z } from 'zod';
import { boardDetailResponse } from './board.js';
import { idInput } from './common.js';
import { textInput } from '../text.js';

/** The most column rules one board can have. */
export const MAX_BOARD_COLUMN_RULES = 100;
/** The most extensions one rule can ask for (any one of them meets it). */
export const MAX_RULE_EXTENSIONS = 10;
/** The most task types a rule can be limited to. */
export const MAX_RULE_TASK_TYPES = 100;
/** The longest extension, its dot included (".sql" is 4). */
export const EXTENSION_MAX_LENGTH = 17;

/** The kinds of requirement a rule can have. Stored as written (`board_column_rules.requirement`). */
export const columnRuleRequirementKinds = ['attachment_extension', 'description_text'] as const;
export const REQUIREMENT_TEXT_MAX_LENGTH = 255;
export type ColumnRuleRequirementKind = (typeof columnRuleRequirementKinds)[number];

/**
 * An extension as people type it, ".sql", "sql" or ".SQL", stored and compared as ".sql": a dot
 * and letters or digits, in lower case, so a file named "Script.SQL" meets ".sql".
 */
export const extensionInput = z
  .string()
  .trim()
  .regex(/^\.?[A-Za-z0-9]{1,16}$/, 'An extension is letters or digits, like .sql')
  .transform((value) => `.${value.replace(/^\./, '').toLowerCase()}`);

/** What a rule requires; each new kind is one more member of this union. */
export const columnRuleRequirementInput = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('attachment_extension'),
    /** Any one of them meets the rule. Repeats are dropped. */
    extensions: z
      .array(extensionInput)
      .min(1)
      .max(MAX_RULE_EXTENSIONS)
      .transform((extensions) => [...new Set(extensions)]),
  }),
  z.strictObject({
    kind: z.literal('description_text'),
    text: textInput({ min: 1, max: REQUIREMENT_TEXT_MAX_LENGTH }),
  }),
]);
export type ColumnRuleRequirement = z.output<typeof columnRuleRequirementInput>;
export const columnRuleRequirementResponse = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('attachment_extension'), extensions: z.array(z.string()) }),
  z.object({ kind: z.literal('description_text'), text: z.string() }),
]);

/** `POST /boards/:id/column-rules` and `PUT /column-rules/:id`: the whole rule. */
export const columnRuleBody = z.strictObject({
  /** The column (a stage of the board) the rule guards. */
  stageId: idInput,
  requirement: columnRuleRequirementInput,
  /** The task types it is for; null is every type (a task with no type included). */
  taskTypeIds: z
    .array(idInput)
    .min(1)
    .max(MAX_RULE_TASK_TYPES)
    .refine((ids) => new Set(ids.map((id) => id.toUpperCase())).size === ids.length, {
      error: 'Each type at most once',
    })
    .nullable(),
});
export type ColumnRuleBody = z.input<typeof columnRuleBody>;
export type ColumnRuleInput = z.output<typeof columnRuleBody>;

export const columnRuleResponse = z.object({
  id: z.string(),
  stageId: z.string(),
  stageName: z.string(),
  requirement: columnRuleRequirementResponse,
  /** The types it is for, by name; null is every type. */
  taskTypes: z.array(z.object({ id: z.string(), name: z.string() })).nullable(),
});
export type ColumnRuleResponse = z.infer<typeof columnRuleResponse>;

/** The board's column rules, in column order, then oldest first. */
export const columnRuleListResponse = z.object({ items: z.array(columnRuleResponse) });
export type ColumnRuleListResponse = z.infer<typeof columnRuleListResponse>;

/**
 * `GET /boards/:id/blocked-tasks`: the board's open tasks that miss a column rule ("Bloqueadas"),
 * each with the rules it misses, and the board's rules, so a card can say what is missing.
 */
export const boardBlockedTasksResponse = z.object({
  tasks: z.array(z.object({ taskId: z.string(), ruleIds: z.array(z.string()) })),
  rules: z.array(columnRuleResponse),
});
export type BoardBlockedTasksResponse = z.infer<typeof boardBlockedTasksResponse>;

/**
 * One unmet rule, as a refused move names it (`column_requirements_unmet`, details `unmet`): the
 * rule and what it asks for, so the client can say what is missing ("anexe um arquivo .sql").
 */
export const unmetColumnRule = z.object({
  ruleId: z.string(),
  requirement: columnRuleRequirementResponse,
});
export type UnmetColumnRule = z.infer<typeof unmetColumnRule>;

/**
 * `details` of a `column_requirements_unmet` refusal: the column, what is missing, and whether
 * the actor may move anyway ("Mover tarefas sem cumprir os requisitos"), sending
 * `overrideColumnRules: true`.
 */
export type ColumnRequirementsUnmetDetails = {
  stageId: string;
  stageName: string;
  unmet: UnmetColumnRule[];
  canOverride: boolean;
};

// Copying a board's automations ("Copiar automações de", user request 2026-11-29): sprints get a
// new board every cycle, and its rules come along.

/** `replace`: the board's rules become the source's. `add`: the source's join the board's own. */
export const automationCopyModes = ['replace', 'add'] as const;
export type AutomationCopyMode = (typeof automationCopyModes)[number];

/** `POST /boards/:id/automations/copy`: bring another board's rules into this one. */
export const copyAutomationsBody = z.strictObject({
  fromBoardId: idInput,
  mode: z.enum(automationCopyModes),
});
export type CopyAutomationsBody = z.input<typeof copyAutomationsBody>;

/**
 * What a copy left out: column rules whose column the board has no column of that name for, and
 * (adding) chain rules whose trigger type already has one here.
 */
export const automationCopyReport = z.object({
  chainRulesCopied: z.number().int(),
  columnRulesCopied: z.number().int(),
  skippedColumnRules: z.array(
    z.object({
      stageName: z.string(),
      requirement: columnRuleRequirementResponse,
    }),
  ),
  skippedChainRules: z.array(z.object({ triggerTypeName: z.string() })),
  /** How many of the board's tasks the copied chain rules change, right after (chain-rule.ts). */
  tasksToUpdate: z.number().int().nonnegative(),
});
export type AutomationCopyReport = z.infer<typeof automationCopyReport>;

/** `POST /boards`: the new board, and what "Copiar automações de" copied (null: nothing asked). */
export const createdBoardResponse = boardDetailResponse.extend({
  automationCopy: automationCopyReport.nullable(),
});
export type CreatedBoardResponse = z.infer<typeof createdBoardResponse>;
