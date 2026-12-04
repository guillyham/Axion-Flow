// A person's explanation for one workday; a reason is optional when details explain it.
import { z } from 'zod';
import { dayInput, timeEntryListQuery } from './time.js';

export const dayJustificationBody = z
  .strictObject({
    workedOn: dayInput,
    reason: z.string().trim().min(1).max(120).nullable().default(null),
    details: z.string().trim().max(2000).default(''),
  })
  .refine((body) => (body.reason !== null && body.reason !== 'Outro') || body.details !== '', {
    error: 'Explain the day in details',
  });
export type DayJustificationBody = z.input<typeof dayJustificationBody>;
export const dayJustificationResponse = z.object({
  workedOn: z.string(),
  reason: z.string().nullable(),
  details: z.string(),
});
export type DayJustificationResponse = z.infer<typeof dayJustificationResponse>;
export const dayJustificationListResponse = z.object({ items: z.array(dayJustificationResponse) });
export const dayJustificationQuery = timeEntryListQuery;
