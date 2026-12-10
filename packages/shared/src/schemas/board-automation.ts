// Board automations, "Criar em outro quadro" (docs/design/automations/cross-board-chain.md, approved
// by the owner 2026-12-03): a board's rule that, when a task enters one of its columns, creates a
// task on another board (the current sprint of a family of boards, or a fixed board) with the
// hours planning agreed for it (Planejamento, `task_planned_estimates`).
import { z } from 'zod';
import { idInput, isoDateTime } from './common.js';
import {
  chainTaskResponse,
  MAX_TASK_FOLLOWUPS,
  removablePersonResponse,
  TASK_TITLE_MAX,
} from './task.js';
import { textInput } from '../text.js';

export const MAX_BOARD_AUTOMATIONS = 50;
export const BOARD_AUTOMATION_NAME_MAX = 120;
/** The longest name stem a "sprint atual" rule looks for ("Sprint", "Release Mobile"). */
export const BOARD_NAME_STEM_MAX = 120;
/** Planning poker hours for one task: up to 999 hours, in minutes. */
export const PLANNED_ESTIMATE_MINUTES_MAX = 999 * 60;

/**
 * Where the created task goes:
 * - `current_sprint`: the sprint board, among boards whose names start with `targetNameStem`,
 *   whose dates include the delivery day; without one, the highest-numbered board of that stem;
 * - `fixed_board`: always `targetBoardId`.
 */
export const boardAutomationTargetModes = ['current_sprint', 'fixed_board'] as const;
export type BoardAutomationTargetMode = (typeof boardAutomationTargetModes)[number];

/**
 * What a rule does when Planejamento lacks hours for a task it will create:
 * `create_and_warn` creates it without an estimate and tells people; `skip_and_warn` creates
 * nothing and tells people.
 */
export const boardAutomationMissingEstimatePolicies = ['create_and_warn', 'skip_and_warn'] as const;
export type BoardAutomationMissingEstimatePolicy =
  (typeof boardAutomationMissingEstimatePolicies)[number];

/** What one run did. */
export const boardAutomationRunOutcomes = ['created', 'skipped'] as const;
export type BoardAutomationRunOutcome = (typeof boardAutomationRunOutcomes)[number];

/**
 * Why a run created nothing, or (`missing_estimate` with `created`) created something incomplete:
 * - `no_target_board`: no current sprint of that name, or the fixed board is gone;
 * - `not_allowed`: the person who saved the rule may no longer create tasks there;
 * - `not_visible`: they no longer see the task that started it;
 * - `missing_estimate`: Planejamento lacked hours (the rule creates nothing, or warns);
 * - `loop_stopped`: the event came from this rule itself, or from a chain of 3 rules;
 * - `failed`: anything else.
 */
export const boardAutomationSkipReasons = [
  'no_target_board',
  'not_allowed',
  'not_visible',
  'missing_estimate',
  'loop_stopped',
  'failed',
] as const;
export type BoardAutomationSkipReason = (typeof boardAutomationSkipReasons)[number];

/**
 * `POST /tasks/:number/rule-tasks/:automationId` (Criar, owner 2026-12-10): what the rule did. The
 * created task's number only for whoever sees it.
 */
export const ruleTasksCreateResponse = z.object({
  outcome: z.enum(boardAutomationRunOutcomes),
  createdTaskNumber: z.number().int().nullable(),
  skipReason: z.enum(boardAutomationSkipReasons).nullable(),
});
export type RuleTasksCreateResponse = z.infer<typeof ruleTasksCreateResponse>;

/** A rule chain stops after this many rules (cross-board-chain.md §6). */
export const BOARD_AUTOMATION_CHAIN_LIMIT = 3;

/** A rule's fields, before the check that its target is complete (`boardAutomationBody`). */
export const boardAutomationFields = z.strictObject({
  name: textInput({ min: 1, max: BOARD_AUTOMATION_NAME_MAX }),
  isEnabled: z.boolean(),
  /** Quando: the column of this board a task enters. */
  triggerStageId: idInput,
  /** Se: only tasks of this type; null for any type. */
  taskTypeId: idInput.nullable(),
  targetMode: z.enum(boardAutomationTargetModes),
  /** For `current_sprint`: the start of the boards' names, such as "Sprint". */
  targetNameStem: textInput({ min: 1, max: BOARD_NAME_STEM_MAX }).nullable(),
  /** For `fixed_board`. */
  targetBoardId: idInput.nullable(),
  /** The type of the task created on the target board. */
  createdTypeId: idInput,
  missingEstimatePolicy: z.enum(boardAutomationMissingEstimatePolicies),
});

/** A "sprint atual" rule names its boards; a fixed one names its board. */
export function checkBoardAutomationTarget(
  rule: {
    targetMode: BoardAutomationTargetMode;
    targetNameStem: string | null;
    targetBoardId: string | null;
  },
  context: z.RefinementCtx,
): void {
  if (rule.targetMode === 'current_sprint' && rule.targetNameStem === null) {
    context.addIssue({ code: 'custom', path: ['targetNameStem'], message: 'Choose the boards' });
  }
  if (rule.targetMode === 'fixed_board' && rule.targetBoardId === null) {
    context.addIssue({ code: 'custom', path: ['targetBoardId'], message: 'Choose the board' });
  }
}

/** `POST /boards/:id/automations`, `PUT /board-automations/:id`: the whole rule. */
export const boardAutomationBody = boardAutomationFields.superRefine(checkBoardAutomationTarget);
export type BoardAutomationBody = z.infer<typeof boardAutomationBody>;

/** A board as the rule names it: the sprint dates when it is a sprint. */
export const boardAutomationTargetBoard = z.object({
  id: z.string(),
  name: z.string(),
  sprintStartsOn: z.string().nullable(),
  sprintEndsOn: z.string().nullable(),
});
export type BoardAutomationTargetBoard = z.infer<typeof boardAutomationTargetBoard>;

/**
 * One task the rule creates, in order: the rule's own type first (`created`), then the target
 * board's Tarefas seguintes for that type (`followup`).
 */
export const boardAutomationRow = z.object({
  typeId: z.string(),
  typeName: z.string(),
  role: z.enum(['created', 'followup']),
});
export type BoardAutomationRow = z.infer<typeof boardAutomationRow>;

/** How a rule has been running: the last 30 days, and the latest problem. */
export const boardAutomationStats = z.object({
  runsLast30Days: z.number().int(),
  missingEstimatesLast30Days: z.number().int(),
  problemsLast30Days: z.number().int(),
  lastProblem: z
    .object({
      reason: z.enum(boardAutomationSkipReasons),
      taskNumber: z.number().int().nullable(),
      at: isoDateTime,
    })
    .nullable(),
});
export type BoardAutomationStats = z.infer<typeof boardAutomationStats>;

export const boardAutomationResponse = z.object({
  id: z.string(),
  boardId: z.string(),
  name: z.string(),
  isEnabled: z.boolean(),
  triggerStageId: z.string(),
  taskTypeId: z.string().nullable(),
  targetMode: z.enum(boardAutomationTargetModes),
  targetNameStem: z.string().nullable(),
  targetBoardId: z.string().nullable(),
  createdTypeId: z.string(),
  missingEstimatePolicy: z.enum(boardAutomationMissingEstimatePolicies),
  /** Who last saved it: the rule acts with their permissions. */
  savedBy: z.object({ id: z.string(), name: z.string() }),
  /** Where it would create a task today; null when nowhere. */
  targetToday: boardAutomationTargetBoard.nullable(),
  /** The tasks it creates, in order, as the target board's chain is today. */
  rows: z.array(boardAutomationRow),
  stats: boardAutomationStats,
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type BoardAutomationResponse = z.infer<typeof boardAutomationResponse>;
export const boardAutomationListResponse = z.object({ items: z.array(boardAutomationResponse) });
export type BoardAutomationListResponse = z.infer<typeof boardAutomationListResponse>;

/**
 * `POST /boards/:id/automations/preview`: what a rule (saved or not) would do. Without a task, the
 * target board today and the rows; with `taskNumber`, also whether that task starts it and the
 * hours Planejamento has for each row (Simular). Changes nothing.
 */
/**
 * A rule as written so far, for the preview. The created type may still be missing: where the
 * rule goes today does not depend on it ("Hoje: Sprint 161" shows as soon as "Sprint" is chosen),
 * and without it there are no rows.
 */
export const boardAutomationPreviewRule = boardAutomationFields
  .extend({ createdTypeId: idInput.nullable() })
  .superRefine(checkBoardAutomationTarget);
export type BoardAutomationPreviewRule = z.infer<typeof boardAutomationPreviewRule>;

export const boardAutomationPreviewBody = z
  .strictObject({
    rule: boardAutomationPreviewRule,
    taskNumber: z.number().int().positive().optional(),
    /** The saved rule being simulated, so a board chosen on the task's Planejamento counts. */
    automationId: idInput.optional(),
  })
  // Simular evaluates the whole rule for the task, created type included.
  .refine((body) => body.taskNumber === undefined || body.rule.createdTypeId !== null, {
    path: ['rule', 'createdTypeId'],
    message: 'Choose the created type',
  });
export type BoardAutomationPreviewBody = z.infer<typeof boardAutomationPreviewBody>;

export const boardAutomationPreviewResponse = z.object({
  target: boardAutomationTargetBoard.nullable(),
  /** The column the created task would go to (the target board's first). */
  targetStageName: z.string().nullable(),
  rows: z.array(boardAutomationRow.extend({ estimateMinutes: z.number().int().nullable() })),
  task: z
    .object({
      number: z.number().int(),
      title: z.string(),
      conditionsMatch: z.boolean(),
      /** What a run would come to: a task created, or the reason nothing would be. */
      wouldCreate: z.boolean(),
      reason: z.enum(boardAutomationSkipReasons).nullable(),
    })
    .nullable(),
});
export type BoardAutomationPreviewResponse = z.infer<typeof boardAutomationPreviewResponse>;

/**
 * `PUT /tasks/:number/planned-estimates/:typeId`: hours for one row; null clears them. `isOngoing`
 * (owner, 2026-12-10) makes the row Contínua, with no hours: both together are refused. Left out,
 * Contínua stays as it is, except that hours end it.
 */
export const plannedEstimateFields = z.strictObject({
  estimateMinutes: z.number().int().positive().max(PLANNED_ESTIMATE_MINUTES_MAX).nullable(),
  isOngoing: z.boolean().optional(),
});
export const plannedEstimateBody = plannedEstimateFields.refine(
  (body) => !(body.isOngoing === true && body.estimateMinutes !== null),
  { message: 'A Contínua step has no hours', path: ['estimateMinutes'] },
);
export type PlannedEstimateBody = z.infer<typeof plannedEstimateBody>;

/**
 * `PUT /tasks/:number/planned-steps/:automationId` (owner, 2026-12-10): the steps the rule creates
 * after its own task, for this task only, in order; types of the company, each once, never the
 * rule's own type. The board's own steps again give the task back to the rule.
 */
export const plannedStepsBody = z.strictObject({
  typeIds: z
    .array(idInput)
    .max(MAX_TASK_FOLLOWUPS)
    .refine(
      (ids) => new Set(ids.map((typeId) => typeId.toUpperCase())).size === ids.length,
      'Each type at most once',
    ),
});
export type PlannedStepsBody = z.infer<typeof plannedStepsBody>;

/**
 * `PUT /tasks/:number/planned-assignees/:typeId`: the person planning picked for one row; null
 * leaves it to nobody yet.
 */
export const plannedAssigneeBody = z.strictObject({ userId: idInput.nullable() });
export type PlannedAssigneeBody = z.infer<typeof plannedAssigneeBody>;

/** A person in Planejamento: who a row goes to, or someone who may be picked. */
const plannedPerson = z.object({ id: z.string(), name: z.string() });

/**
 * `PUT /tasks/:number/planned-targets/:automationId`: the board this task's rule creates on,
 * chosen for this task only; null goes back to the rule's own target.
 */
export const plannedTargetBody = z.strictObject({ boardId: idInput.nullable() });
export type PlannedTargetBody = z.infer<typeof plannedTargetBody>;

/**
 * `PUT /tasks/:number/planned-projects/:automationId`: the project of the task this task's rule
 * creates, chosen for this task only; null goes back to this task's own project.
 */
export const plannedProjectBody = z.strictObject({ projectId: idInput.nullable() });
export type PlannedProjectBody = z.infer<typeof plannedProjectBody>;

/**
 * `PUT /tasks/:number/planned-titles/:automationId`: the title of the task this task's rule
 * creates, planned for this task only. Cleaned as a task title; an empty one, null, or this task's
 * own title goes back to this task's title, so clearing the field is how the choice is undone.
 */
export const plannedTitleBody = z.strictObject({
  title: textInput({ min: 0, max: TASK_TITLE_MAX }).nullable(),
});
export type PlannedTitleBody = z.infer<typeof plannedTitleBody>;

/**
 * `GET /tasks/:number/planning`: the Planejamento section. One group per board rule that applies
 * to the task (its board, its type); empty when none does, and the panel then hides the section.
 */
export const taskPlanningResponse = z.object({
  groups: z.array(
    z.object({
      automationId: z.string(),
      automationName: z.string(),
      targetMode: z.enum(boardAutomationTargetModes),
      /** Where the task goes: the board chosen on this task, else the rule's target today. */
      target: boardAutomationTargetBoard.nullable(),
      /** The rule's own target today (the current sprint, or its fixed board). */
      ruleTarget: boardAutomationTargetBoard.nullable(),
      /** The board chosen on this task instead of the rule's target; null when it keeps the rule's. */
      chosenBoardId: z.string().nullable(),
      /**
       * The project chosen on this task for the task the rule creates; null when it takes this
       * task's own project.
       */
      chosenProject: z.object({ id: z.string(), name: z.string() }).nullable(),
      /**
       * The title planned on this task for the task the rule creates; null when it takes this
       * task's own title. Kept once the rule created its task, as the record of the title it took.
       */
      chosenTitle: z.string().nullable(),
      /**
       * The task this rule already created from this one (its latest run), where, and in which
       * project (the one it is in now; null without one). From then on "Vai para" and "Projeto" are
       * a record and no longer change. `number` is null when the person does not see that task;
       * null as a whole while the rule has created nothing (or its task was deleted).
       */
      createdTask: z
        .object({
          number: z.number().int().nullable(),
          boardName: z.string().nullable(),
          projectName: z.string().nullable(),
        })
        .nullable(),
      /**
       * Who may be picked for its rows: the people who may be assigned on the board it goes to
       * (the assignee pickers' list there, never a bot), by name. Empty without a board today.
       */
      assignablePeople: z.array(plannedPerson),
      /**
       * A person moved the task into the rule's column and the rule waits for their Criar (owner,
       * 2026-12-10): Tarefas encadeadas offer it until someone says Criar or the task moves on.
       */
      isAwaitingCreation: z.boolean(),
      rows: z.array(
        boardAutomationRow.extend({
          estimateMinutes: z.number().int().nullable(),
          /** Contínua: created as Contínua, with no hours, and not missing any (2026-12-10). */
          isOngoing: z.boolean(),
          /** The person planning picked for the row; null for nobody yet. */
          plannedAssignee: removablePersonResponse.nullable(),
          /**
           * The row's task once the rule has created it (the created task, or one of its chain
           * steps), for whoever sees it; null before, or when hidden.
           */
          task: chainTaskResponse.nullable(),
        }),
      ),
    }),
  ),
  /** The newest change of any row: "Combinado em 01/12 por Rafael". */
  lastChange: z
    .object({ by: z.object({ id: z.string(), name: z.string() }), at: isoDateTime })
    .nullable(),
  /** Whether the person may change the hours and people (the same as the task's Estimativa). */
  canEdit: z.boolean(),
  /**
   * For a task a board rule created, or a follow-up of one: the task whose Planejamento gave its
   * hours ("2h do Planejamento de #64000"; without hours, "sem estimativa do planejamento").
   * `taskNumber` is null when the person does not see that task. Null for any other task.
   */
  plannedFrom: z.object({ taskNumber: z.number().int().nullable() }).nullable(),
});
export type TaskPlanningResponse = z.infer<typeof taskPlanningResponse>;
