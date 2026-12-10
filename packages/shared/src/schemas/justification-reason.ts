// Motivos de justificativa: the company's list of reasons a day can be justified with, kept in
// Configurações and offered in Eu › Ajustar › Justificar o dia. Archived, never deleted (spec §24).
import { z } from 'zod';
import { textInput } from '../text.js';
import { hasAnyField, idInput, isoDateTime, NO_FIELDS_MESSAGE } from './common.js';

/** The longest reason: a saved justification keeps its text in a column of this length. */
export const JUSTIFICATION_REASON_MAX = 120;

/**
 * The choice Justificar o dia always offers after the company's own reasons. It explains nothing
 * by itself, so it asks for details (time-justification.ts).
 */
export const OTHER_REASON = 'Outro';

/** Compares like the names in the database (collation rr_ci): case and accents do not count. */
const ignoringCaseAndAccents = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/** Whether a reason would read as the fixed "Outro", which the list may not shadow. */
export function isOtherReason(name: string): boolean {
  return ignoringCaseAndAccents.compare(name.trim(), OTHER_REASON) === 0;
}

/** A reason's text, in the list and on a justified day alike: cleaned, then counted. */
export const reasonTextInput = textInput({ max: JUSTIFICATION_REASON_MAX });

const reasonNameInput = reasonTextInput.refine((name) => !isOtherReason(name), {
  error: `"${OTHER_REASON}" is always offered: it cannot be one of the company's reasons`,
});

export const justificationReasonResponse = z.object({
  id: z.string(),
  name: z.string(),
  /** Its place among the active reasons, the lowest first; gaps are normal. */
  position: z.number().int(),
  /** Archived: no longer offered; the days justified with it keep their text. */
  isArchived: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type JustificationReasonResponse = z.infer<typeof justificationReasonResponse>;

/** The active reasons in their order; when asked for, the archived ones after them. Not paged. */
export const justificationReasonListResponse = z.object({
  items: z.array(justificationReasonResponse),
});
export type JustificationReasonListResponse = z.infer<typeof justificationReasonListResponse>;

/** `GET /justification-reasons`: `includeArchived=true` is for whoever keeps the list. */
export const justificationReasonListQuery = z.object({
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

/** `POST /justification-reasons`: the new reason goes to the end of the list. */
export const createJustificationReasonBody = z.strictObject({ name: reasonNameInput });
export type CreateJustificationReasonBody = z.input<typeof createJustificationReasonBody>;

/** `PATCH /justification-reasons/:id`: the fields to change, at least one. */
export const updateJustificationReasonBody = z
  .strictObject({
    name: reasonNameInput.optional(),
    isArchived: z.boolean().optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateJustificationReasonBody = z.input<typeof updateJustificationReasonBody>;

/** The most reasons one order holds: far above any real list, it keeps one transaction small. */
const MAX_ORDERED_REASONS = 500;

/** `PUT /justification-reasons/order`: every active reason, in the order to offer them. */
export const justificationReasonOrderBody = z.strictObject({
  reasonIds: z
    .array(idInput)
    .max(MAX_ORDERED_REASONS)
    .refine((ids) => new Set(ids).size === ids.length, 'A reason appears only once'),
});
export type JustificationReasonOrderBody = z.input<typeof justificationReasonOrderBody>;
