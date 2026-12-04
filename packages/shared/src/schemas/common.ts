// Pieces the entity schemas share.
import { z } from 'zod';
import { textInput } from '../text.js';

/** A name as a request sends it: cleaned (text.ts), 1 to 255 characters. */
export const nameInput = textInput({ max: 255 });

/**
 * An id in a request (path or body). Deliberately loose: a value that is no id of ours simply
 * finds nothing, and the answer is the same 404 as for a row the caller may not see.
 *
 * Upper-cased: ids are upper-case ULIDs and the database compares them by their bytes (migration
 * 0012_ids_collate_c), so an id typed or linked in lower case still names the same row, as it
 * did when ids compared through the case-insensitive rr_ci collation.
 */
export const idInput = z
  .string()
  .min(1)
  .max(64)
  .overwrite((value) => value.toUpperCase());

/** `idInput` for an id that must be sent: `message` is the error when it is missing or null. */
export function requiredIdInput(message: string) {
  return z
    .string({ error: (issue) => (issue.input == null ? message : undefined) })
    .min(1)
    .max(64)
    .overwrite((value) => value.toUpperCase());
}

/** `/:id` path parameters. */
export const idParams = z.object({ id: idInput });

/** A moment in a response: ISO 8601, UTC. */
export const isoDateTime = z.iso.datetime();

/** For a PATCH body: at least one field must be sent. */
export function hasAnyField(body: Record<string, unknown>): boolean {
  return Object.values(body).some((value) => value !== undefined);
}

export const NO_FIELDS_MESSAGE = 'Send at least one field to change';
