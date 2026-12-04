import { z } from 'zod';
import { hasAnyField, isoDateTime, nameInput, NO_FIELDS_MESSAGE } from './common.js';

export const clientResponse = z.object({
  id: z.string(),
  name: z.string(),
  /** Runrun.it's "Código"; null when the client has none. */
  code: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type ClientResponse = z.infer<typeof clientResponse>;

/** `POST /clients`. */
export const createClientBody = z.strictObject({
  name: nameInput,
  isActive: z.boolean().default(true),
});
export type CreateClientBody = z.input<typeof createClientBody>;

/** `PATCH /clients/:id`: the fields to change, at least one. */
export const updateClientBody = z
  .strictObject({ name: nameInput.optional(), isActive: z.boolean().optional() })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateClientBody = z.input<typeof updateClientBody>;
