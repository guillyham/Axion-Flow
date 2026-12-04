// Brazilian location discovery and reviewed calendar imports; no provider response is trusted raw.
import { z } from 'zod';
import { idInput } from './common.js';
import { textInput } from '../text.js';

export const BRAZIL_STATES = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
] as const;
export const holidayLocationQuery = z.object({
  state: z.enum(BRAZIL_STATES),
  search: z.string().trim().min(2).max(100),
});
export const holidayLocationResponse = z.object({
  items: z.array(z.object({ id: z.string(), name: z.string() })),
});
export const holidayLookupQuery = z
  .object({
    year: z.coerce.number().int().min(2000).max(2100),
    state: z.enum(BRAZIL_STATES).optional(),
    cityId: z
      .string()
      .regex(/^\d{7}$/)
      .optional(),
  })
  .refine((x) => !x.cityId || !!x.state, 'A city requires a state');
export const holidayCandidate = z.object({
  name: textInput({ min: 1, max: 200 }),
  holidayOn: z.iso.date(),
  kind: z.enum(['national', 'state', 'municipal', 'optional']),
});
export const holidayLookupResponse = z.object({
  items: z.array(holidayCandidate),
  municipalFound: z.boolean(),
  sourceUrl: z.string(),
});
export const importHolidaysBody = z.strictObject({
  userId: idInput.optional(),
  items: z
    .array(z.strictObject({ name: textInput({ min: 1, max: 200 }), holidayOn: z.iso.date() }))
    .min(1)
    .max(100),
});
export const importHolidaysResponse = z.object({ added: z.number(), skipped: z.number() });
export type HolidayLookupQuery = z.infer<typeof holidayLookupQuery>;
export type HolidayLookupResponse = z.infer<typeof holidayLookupResponse>;
export type HolidayCandidate = z.infer<typeof holidayCandidate>;
export type HolidayLocation = z.infer<typeof holidayLocationResponse>['items'][number];
export type ImportHolidaysBody = z.infer<typeof importHolidaysBody>;
