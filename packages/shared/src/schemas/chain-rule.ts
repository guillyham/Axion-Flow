// Board chain rules (spec §22, changed 2026-11-28): per task type, the follow-up chain a new task
// of that type gets on the board. Read with `GET /boards/:id/chain-rules`, replaced as a whole with
// `PUT` by whoever has Regras do quadro on the board (the Automações screen edits the list and
// saves it).
import { z } from 'zod';
import { idInput } from './common.js';
import { taskFollowupsInput, taskTypeWorkKinds } from './task.js';

/** The most rules one board can have: one per task type, and a company has a few dozen. */
export const MAX_BOARD_CHAIN_RULES = 200;

/**
 * One rule as `PUT` sends it: the trigger type and its chain, in order (one to five follow-ups,
 * each type at most once, never the trigger type itself).
 */
export const chainRuleInput = z
  .strictObject({
    triggerTypeId: idInput,
    followups: taskFollowupsInput,
  })
  .refine((rule) => rule.followups.length > 0, {
    error: 'A rule has at least one follow-up',
    path: ['followups'],
  })
  .refine((rule) => rule.followups.every((step) => step.typeId !== rule.triggerTypeId), {
    error: 'A type cannot be its own follow-up',
    path: ['followups'],
  });
export type ChainRuleInput = z.output<typeof chainRuleInput>;

/** `PUT /boards/:id/chain-rules`: every rule of the board, each trigger type at most once. */
export const putChainRulesBody = z.strictObject({
  rules: z
    .array(chainRuleInput)
    .max(MAX_BOARD_CHAIN_RULES)
    .refine(
      (rules) => new Set(rules.map((rule) => rule.triggerTypeId)).size === rules.length,
      'Each trigger type at most once',
    ),
});
export type PutChainRulesBody = z.input<typeof putChainRulesBody>;

export const chainRuleStepResponse = z.object({
  typeId: z.string(),
  typeName: z.string(),
  /** The tag of the follow-up's title; null when the type has none (see `followupTag`). */
  shortName: z.string().nullable(),
  /** The type's kind of work, which gives the tag when there is no short name. */
  workKind: z.enum(taskTypeWorkKinds).nullable(),
  /** The most the follow-up should take; null is no limit. */
  maxDurationMinutes: z.number().int().nullable(),
});

export const chainRuleResponse = z.object({
  triggerTypeId: z.string(),
  triggerTypeName: z.string(),
  followups: z.array(chainRuleStepResponse),
});
export type ChainRuleResponse = z.infer<typeof chainRuleResponse>;

/** The board's rules, by trigger type name. */
export const chainRuleListResponse = z.object({ items: z.array(chainRuleResponse) });
export type ChainRuleListResponse = z.infer<typeof chainRuleListResponse>;

/**
 * `PUT /boards/:id/chain-rules`: the rules as saved, and how many of the board's tasks they change
 * (owner, 2026-12-11): the worker brings those in line right after.
 */
export const savedChainRulesResponse = chainRuleListResponse.extend({
  tasksToUpdate: z.number().int().nonnegative(),
});
export type SavedChainRulesResponse = z.infer<typeof savedChainRulesResponse>;
