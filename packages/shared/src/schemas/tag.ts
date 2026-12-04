// Tags (spec §20): company-wide labels set by hand on tasks. Archived, never deleted (spec §24).
import { z } from 'zod';
import { hasAnyField, idInput, isoDateTime, nameInput, NO_FIELDS_MESSAGE } from './common.js';

/** A colour as the Configurações panel sends it: `#RRGGBB`. */
export const hexColorInput = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'must be a colour like #7C3AED');

export const tagResponse = z.object({
  id: z.string(),
  name: z.string(),
  /** A CSS colour for the chip; null when the tag has none. */
  color: z.string().nullable(),
  /** Archived: left out of pickers, still shown on the tasks that carry it. */
  isArchived: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type TagResponse = z.infer<typeof tagResponse>;

/** `GET /tags`: every tag of the company, archived ones too, by name. Not paged: a company has few. */
export const tagListResponse = z.object({ items: z.array(tagResponse) });
export type TagListResponse = z.infer<typeof tagListResponse>;

/** `POST /tags`. */
export const createTagBody = z.strictObject({
  name: nameInput,
  color: hexColorInput.nullable().default(null),
});
export type CreateTagBody = z.input<typeof createTagBody>;

/** `PATCH /tags/:id`: the fields to change, at least one. `isArchived` archives or restores it. */
export const updateTagBody = z
  .strictObject({
    name: nameInput.optional(),
    color: hexColorInput.nullable().optional(),
    isArchived: z.boolean().optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateTagBody = z.input<typeof updateTagBody>;

/** The most tags one task carries. */
export const MAX_TASK_TAGS = 50;

/** `PUT /tasks/:number/tags`: every tag the task should carry; the others come off. */
export const setTaskTagsBody = z.strictObject({
  tagIds: z
    .array(idInput)
    .max(MAX_TASK_TAGS)
    .refine((ids) => new Set(ids.map((id) => id.toUpperCase())).size === ids.length, {
      error: 'A tag may be sent only once',
    }),
});
export type SetTaskTagsBody = z.input<typeof setTaskTagsBody>;

/** A tag on a task, as the task's response shows it. */
export const taskTagResponse = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string().nullable(),
  isArchived: z.boolean(),
});
export type TaskTagResponse = z.infer<typeof taskTagResponse>;
