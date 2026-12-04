// Cursor pagination, the same for every list of the API:
// `?limit=1..100` (default 50) and `?cursor=<opaque>`; the answer is `{ items, nextCursor }`.
import { z } from 'zod';

export const PAGE_LIMIT_DEFAULT = 50;
export const PAGE_LIMIT_MAX = 100;
/** No cursor the API hands out comes close; longer values are refused unread. */
export const PAGE_CURSOR_MAX_LENGTH = 1024;

/**
 * The query string of a list route. A route with filters of its own extends it:
 * `pageQuery.extend({ clientId: z.string().optional() })`.
 */
export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
  cursor: z.string().min(1).max(PAGE_CURSOR_MAX_LENGTH).optional(),
});

/** As it arrives: `limit` still a string, both keys optional. */
export type PageQueryInput = z.input<typeof pageQuery>;
/** After validation: `limit` is a number and always set. */
export type PageQuery = z.output<typeof pageQuery>;

/** One page of a list. `nextCursor` is null on the last page. */
export type Page<T> = { items: T[]; nextCursor: string | null };

/** The response schema of a list route: `pageOf(clientResponse)`. */
export function pageOf<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}
