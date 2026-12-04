import { z } from 'zod';
import { hasAnyField, idInput, isoDateTime, nameInput, NO_FIELDS_MESSAGE } from './common.js';
import { pageQuery } from './pagination.js';
import { taskDescriptionInput } from './task.js';
import { dayInput } from './time.js';

export const projectResponse = z.object({
  id: z.string(),
  clientId: z.string(),
  name: z.string(),
  isClosed: z.boolean(),
  closedAt: isoDateTime.nullable(),
  /** Sanitized HTML, or null. */
  description: z.string().nullable(),
  startsOn: z.string().nullable(),
  desiredDueOn: z.string().nullable(),
  isVisibleToEveryone: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type ProjectResponse = z.infer<typeof projectResponse>;

/** `GET /projects`: paging, and optionally only one client's projects. */
export const projectListQuery = pageQuery.extend({ clientId: idInput.optional() });

/** `POST /projects`. */
export const createProjectBody = z.strictObject({
  clientId: idInput,
  name: nameInput,
  isClosed: z.boolean().default(false),
  description: taskDescriptionInput.nullable().default(null),
  startsOn: dayInput.nullable().default(null),
  desiredDueOn: dayInput.nullable().default(null),
});
export type CreateProjectBody = z.input<typeof createProjectBody>;

/** At most this many people, and this many teams, chosen to see one project. */
export const PROJECT_VIEWERS_MAX = 1000;

/** `PATCH /projects/:id`: the fields to change, at least one. */
export const updateProjectBody = z
  .strictObject({
    clientId: idInput.optional(),
    name: nameInput.optional(),
    isClosed: z.boolean().optional(),
    /** HTML or plain text, stored sanitized like a task's; no text → none. */
    description: taskDescriptionInput.nullable().optional(),
    startsOn: dayInput.nullable().optional(),
    desiredDueOn: dayInput.nullable().optional(),
    /** Visibilidade: "Visível para todos" (true) or "Apenas usuários selecionados" (false). */
    isVisibleToEveryone: z.boolean().optional(),
    /**
     * The people and the teams who see the project while it is not visible to everyone: the whole
     * list, replacing the one before. Kept while it is visible to everyone, too.
     */
    viewerUserIds: z.array(idInput).max(PROJECT_VIEWERS_MAX).optional(),
    viewerTeamIds: z.array(idInput).max(PROJECT_VIEWERS_MAX).optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateProjectBody = z.input<typeof updateProjectBody>;
