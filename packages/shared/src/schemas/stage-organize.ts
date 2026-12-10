// Organizar coluna: the order a person picks for a column's tasks (urgent first, then task types).
import { z } from 'zod';
import { idInput } from './common.js';

/** The entry that stands for every urgent task, whatever its type. */
export const URGENT_ORGANIZE_ENTRY = 'urgent';

/** The most entries an order can have: a company has a few dozen task types at most. */
export const ORGANIZE_ORDER_MAX = 100;

export const organizeStageBody = z.strictObject({
  /** First to last: `urgent` and task type ids. Tasks matching none of them go at the end. */
  order: z
    // `urgent` is matched first: idInput would upper-case it into an id that names nothing.
    .array(z.union([z.literal(URGENT_ORGANIZE_ENTRY), idInput]))
    .min(1)
    .max(ORGANIZE_ORDER_MAX)
    .refine((entries) => new Set(entries).size === entries.length, {
      message: 'Each entry may appear once',
    }),
  /**
   * "Automático": from now on, tasks entering this column go to their place in the order. Left
   * out, the column stays as it is.
   */
  isOrganizedAutomatically: z.boolean().optional(),
});
export type OrganizeStageBody = z.input<typeof organizeStageBody>;

export const organizeStageResponse = z.object({
  /** How many tasks changed place. */
  moved: z.number().int().nonnegative(),
});
export type OrganizeStageResponse = z.infer<typeof organizeStageResponse>;
