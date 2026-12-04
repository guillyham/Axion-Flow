// Personal automations (Eu › Automações): a person's own When / If / Then rules, run by the
// worker as that person (docs/superpowers/plans/2026-12-03-automations-batch-1.md, spec §7).
import { z } from 'zod';
import { idInput } from './common.js';
import { textInput, multilineTextInput } from '../text.js';

export const MAX_PERSONAL_AUTOMATIONS = 50;
export const MAX_PERSONAL_AUTOMATION_ACTIONS = 10;
export const PERSONAL_AUTOMATION_COMMENT_MAX = 2000;
export const PERSONAL_AUTOMATION_DAY_COUNT_MAX = 365;

/** What starts a rule. The first four existed before batch 1. */
export const personalAutomationTriggers = [
  'timer_started',
  'timer_paused',
  'task_delivered',
  'task_aborted',
  'task_created',
  'task_assigned_to_me',
  'task_moved_to_stage',
  'task_reopened',
  'mentioned',
  'comment_added',
] as const;
export type PersonalAutomationTrigger = (typeof personalAutomationTriggers)[number];

/** Whose action starts it: the owner's, someone else's, or anybody's. */
export const personalAutomationActorScopes = ['me', 'others', 'anyone'] as const;
export type PersonalAutomationActorScope = (typeof personalAutomationActorScopes)[number];

/** Triggers that only the owner's own action can cause, and those only someone else's can. */
const OWN_ACTION_TRIGGERS: readonly PersonalAutomationTrigger[] = ['timer_started', 'timer_paused'];
const OTHERS_ACTION_TRIGGERS: readonly PersonalAutomationTrigger[] = ['mentioned'];

/** The actor scopes a trigger allows, in the order the builder offers them. */
export function actorScopesFor(
  trigger: PersonalAutomationTrigger,
): readonly PersonalAutomationActorScope[] {
  if (OWN_ACTION_TRIGGERS.includes(trigger)) return ['me'];
  if (OTHERS_ACTION_TRIGGERS.includes(trigger)) return ['others'];
  return personalAutomationActorScopes;
}

export const personalAutomationActionKinds = [
  'add_tags',
  'remove_tags',
  'move_to_stage',
  'assign',
  'unassign',
  'follow',
  'set_urgent',
  'clear_urgent',
  'set_due_date',
  'add_comment',
  'notify_me',
  'start_timer',
  'pause_timer',
] as const;
export type PersonalAutomationActionKind = (typeof personalAutomationActionKinds)[number];

const referenceInput = idInput.overwrite((value) => value.toUpperCase());
const tagIdsInput = z
  .array(referenceInput)
  .min(1)
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length)
  .overwrite((ids) => [...ids].sort());

export const personalAutomationAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add_tags'), tagIds: tagIdsInput }),
  z.strictObject({ kind: z.literal('remove_tags'), tagIds: tagIdsInput }),
  z.strictObject({ kind: z.literal('move_to_stage'), stageId: referenceInput }),
  z.strictObject({ kind: z.literal('assign'), userId: referenceInput }),
  z.strictObject({ kind: z.literal('unassign'), userId: referenceInput }),
  z.strictObject({ kind: z.literal('follow') }),
  z.strictObject({ kind: z.literal('set_urgent') }),
  z.strictObject({ kind: z.literal('clear_urgent') }),
  /** The due date becomes `dayCount` calendar days after the trigger, in the company's time zone. */
  z.strictObject({
    kind: z.literal('set_due_date'),
    dayCount: z.number().int().min(0).max(PERSONAL_AUTOMATION_DAY_COUNT_MAX),
  }),
  z.strictObject({
    kind: z.literal('add_comment'),
    body: multilineTextInput({ min: 1, max: PERSONAL_AUTOMATION_COMMENT_MAX }).refine(
      (body) => body.trim() !== '',
      { message: 'The comment is empty' },
    ),
  }),
  z.strictObject({ kind: z.literal('notify_me') }),
  z.strictObject({ kind: z.literal('start_timer') }),
  z.strictObject({ kind: z.literal('pause_timer') }),
]);
export type PersonalAutomationAction = z.infer<typeof personalAutomationAction>;

export const personalAutomationTagPresences = ['has', 'lacks'] as const;
export const personalAutomationUrgencyConditions = ['urgent', 'not_urgent'] as const;
export const personalAutomationAssigneeConditions = ['me', 'not_me'] as const;
export const personalAutomationDeliveryConditions = ['open', 'finished'] as const;

/** Every condition is optional (null: any); all those set must match. */
export const personalAutomationConditions = z.strictObject({
  boardId: referenceInput.nullable(),
  projectId: referenceInput.nullable(),
  taskTypeId: referenceInput.nullable(),
  /** The column the task is in when the rule runs. */
  stageId: referenceInput.nullable().default(null),
  tag: z
    .strictObject({ tagId: referenceInput, presence: z.enum(personalAutomationTagPresences) })
    .nullable()
    .default(null),
  urgency: z.enum(personalAutomationUrgencyConditions).nullable().default(null),
  assignee: z.enum(personalAutomationAssigneeConditions).nullable().default(null),
  /** Open: not in a `done` column; finished: delivered or aborted. */
  delivery: z.enum(personalAutomationDeliveryConditions).nullable().default(null),
});
export type PersonalAutomationConditions = z.infer<typeof personalAutomationConditions>;

export const personalAutomationBody = z
  .strictObject({
    name: textInput({ min: 1, max: 120 }),
    description: multilineTextInput({ min: 0, max: 1000 }),
    isEnabled: z.boolean(),
    trigger: z.enum(personalAutomationTriggers),
    actorScope: z.enum(personalAutomationActorScopes).default('me'),
    /** The column of `task_moved_to_stage`; null for every other trigger. */
    triggerStageId: referenceInput.nullable().default(null),
    conditions: personalAutomationConditions,
    actions: z.array(personalAutomationAction).min(1).max(MAX_PERSONAL_AUTOMATION_ACTIONS),
  })
  .superRefine((rule, context) => {
    if (!actorScopesFor(rule.trigger).includes(rule.actorScope)) {
      context.addIssue({
        code: 'custom',
        path: ['actorScope'],
        message: `"${rule.trigger}" does not take "${rule.actorScope}"`,
      });
    }
    const needsStage = rule.trigger === 'task_moved_to_stage';
    if (needsStage !== (rule.triggerStageId !== null)) {
      context.addIssue({
        code: 'custom',
        path: ['triggerStageId'],
        message: needsStage ? 'Choose the column' : 'Only the column trigger takes a column',
      });
    }
  });
export type PersonalAutomationBody = z.infer<typeof personalAutomationBody>;

/** How a rule has been running, for its card: the last 30 days and the latest problem. */
export const personalAutomationStats = z.object({
  runsLast30Days: z.number().int(),
  lastRanAt: z.iso.datetime().nullable(),
  lastTaskNumber: z.number().int().nullable(),
  problemsLast30Days: z.number().int(),
  lastProblem: z
    .object({
      reason: z.string(),
      taskNumber: z.number().int().nullable(),
      at: z.iso.datetime(),
    })
    .nullable(),
});
export type PersonalAutomationStats = z.infer<typeof personalAutomationStats>;

// A plain object (not the refined body) so that `.extend` keeps working for the response.
export const personalAutomationResponse = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  isEnabled: z.boolean(),
  trigger: z.enum(personalAutomationTriggers),
  actorScope: z.enum(personalAutomationActorScopes),
  triggerStageId: z.string().nullable(),
  conditions: personalAutomationConditions,
  actions: z.array(personalAutomationAction),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  stats: personalAutomationStats,
});
export type PersonalAutomationResponse = z.infer<typeof personalAutomationResponse>;
export const personalAutomationListResponse = z.object({
  items: z.array(personalAutomationResponse),
});
export type PersonalAutomationListResponse = z.infer<typeof personalAutomationListResponse>;

/** Why an action did not act, in the run log and in Simular. */
export const personalAutomationSkipReasons = [
  'not_visible',
  'not_allowed',
  'column_rules',
  'not_applicable',
  'failed',
] as const;
export type PersonalAutomationSkipReason = (typeof personalAutomationSkipReasons)[number];

/** What one run did: changed something, found nothing to change, or could not act at all. */
export const personalAutomationRunOutcomes = ['applied', 'unchanged', 'skipped'] as const;
export type PersonalAutomationRunOutcome = (typeof personalAutomationRunOutcomes)[number];

/** `POST /me/automations/simulate`: a rule (saved or not) against one task, changing nothing. */
export const personalAutomationSimulateBody = z.strictObject({
  rule: personalAutomationBody,
  taskNumber: z.number().int().positive(),
});
export const personalAutomationSimulateResponse = z.object({
  conditionsMatch: z.boolean(),
  actions: z.array(
    z.object({
      position: z.number().int(),
      kind: z.enum(personalAutomationActionKinds),
      outcome: z.enum(['would_change', 'no_change', 'skipped']),
      reason: z.enum(personalAutomationSkipReasons).nullable(),
    }),
  ),
});
export type PersonalAutomationSimulateResponse = z.infer<typeof personalAutomationSimulateResponse>;
