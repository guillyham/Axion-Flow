// Typed project table filters, encoded as one URL/query value so lists can share their view.
import { z } from 'zod';
import { idInput } from './common.js';

export const projectNumberFields = [
  'activity',
  'daysLate',
  'workedHours',
  'remainingHours',
  'totalHours',
  'hoursProgress',
  'notAssignedTasks',
  'queuedTasks',
  'workingTasks',
  'deliveredTasks',
  'totalTasks',
  'tasksProgress',
] as const;
export type ProjectNumberField = (typeof projectNumberFields)[number];
export const projectDateFields = ['createdAt', 'startsOn', 'closedAt', 'desiredDueOn'] as const;
export type ProjectDateField = (typeof projectDateFields)[number];

export const projectNumberRange = z
  .strictObject({
    min: z.number().nonnegative().max(1e12).optional(),
    max: z.number().nonnegative().max(1e12).optional(),
    empty: z.boolean().optional(),
  })
  .refine(
    (range) => range.min === undefined || range.max === undefined || range.min <= range.max,
    'Minimum must not exceed maximum',
  )
  .refine(
    (range) => range.empty !== true || (range.min === undefined && range.max === undefined),
    'Missing values cannot have bounds',
  );
export type ProjectNumberRange = z.infer<typeof projectNumberRange>;

export const projectDateRange = z
  .strictObject({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    empty: z.boolean().optional(),
  })
  .refine(
    (range) => range.from === undefined || range.to === undefined || range.from <= range.to,
    'Start must not follow end',
  )
  .refine(
    (range) => range.empty !== true || (range.from === undefined && range.to === undefined),
    'Missing dates cannot have bounds',
  );
export type ProjectDateRange = z.infer<typeof projectDateRange>;

export const projectFieldFilters = z.strictObject({
  visibility: z.enum(['everyone', 'selected']).optional(),
  clientIds: z.array(idInput).max(100).optional(),
  dates: z.partialRecord(z.enum(projectDateFields), projectDateRange).optional(),
  numbers: z.partialRecord(z.enum(projectNumberFields), projectNumberRange).optional(),
});
export type ProjectFieldFilters = z.infer<typeof projectFieldFilters>;

export const encodedProjectFilters = z
  .string()
  .max(20_000)
  .default('')
  .transform((text, context): ProjectFieldFilters => {
    if (text === '') return {};
    try {
      const result = projectFieldFilters.safeParse(JSON.parse(text));
      if (result.success) return result.data;
    } catch {
      /* Report malformed JSON as a query validation error. */
    }
    context.addIssue({ code: 'custom', message: 'Invalid project filters' });
    return z.NEVER;
  });
