// Company holidays apply to everyone; per-person holidays add to that shared calendar.
import { z } from 'zod';
import { hasAnyField, idInput, NO_FIELDS_MESSAGE } from './common.js';
import { textInput } from '../text.js';
const fields = {
  name: textInput({ min: 1, max: 200 }),
  holidayOn: z.iso.date(),
  isAnnual: z.boolean().default(false),
};
export const createHolidayBody = z.strictObject({
  ...fields,
  userId: idInput.nullable().optional(),
});
export const updateHolidayBody = z
  .strictObject({
    name: fields.name.optional(),
    holidayOn: fields.holidayOn.optional(),
    isAnnual: z.boolean().optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export const holidayListQuery = z.object({ userId: idInput.optional() });
export const holidayResponse = z.object({
  id: z.string(),
  userId: z.string().nullable(),
  name: z.string(),
  holidayOn: z.string(),
  isAnnual: z.boolean(),
});
export const holidayListResponse = z.object({ items: z.array(holidayResponse) });
export type CreateHolidayBody = z.input<typeof createHolidayBody>;
export type UpdateHolidayBody = z.input<typeof updateHolidayBody>;
export type HolidayResponse = z.infer<typeof holidayResponse>;
