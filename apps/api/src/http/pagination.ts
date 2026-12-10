// Cursor pagination for list routes. The schemas (`pageQuery`, `pageOf`) are in `@rr/shared`.
//
// A list is sorted by one sort key and then by id, so the order is total even when many rows
// share the key. The cursor is the (sort key, id) of the last row of a page; the next page is the
// rows that sort after it. A route:
//
//     const { limit, cursor } = parsePage(request.query);
//     const rows = await db.select().from(clients)
//       .where(and(scope, cursor ? or(gt(clients.name, cursor.key as string),
//         and(eq(clients.name, cursor.key as string), gt(clients.id, cursor.id))) : undefined))
//       .orderBy(clients.name, clients.id)
//       .limit(limit + 1);                      // one more, to know whether a page follows
//     return pageResponse(rows.map(toResponse), limit, (row) => row.name);
import { AppError, pageQuery, type Page } from '@rr/shared';
import { and, eq, gt, lt, or, type AnyColumn, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { validationError } from './errors.js';

/** A sort key as the cursor carries it. A date goes in as its ISO string or its milliseconds. */
export type CursorKey = string | number | null;

/** Where a page ended: the sort key and the id of its last row. */
export type Cursor = { key: CursorKey; id: string };

export type PageRequest = { limit: number; cursor: Cursor | null };

const cursorTuple = z.tuple([z.union([z.string(), z.number(), z.null()]), z.string().min(1)]);

/** The opaque `cursor` value for a row: base64url of the JSON `[key, id]`. */
export function encodeCursor(row: Cursor): string {
  return Buffer.from(JSON.stringify([row.key, row.id]), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): Cursor {
  if (/^[A-Za-z0-9_-]+$/.test(cursor)) {
    try {
      const parsed = cursorTuple.safeParse(
        JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
      );
      if (parsed.success) return { key: parsed.data[0], id: parsed.data[1] };
    } catch {
      // Not JSON: refused below.
    }
  }
  throw invalidCursor();
}

function invalidCursor(): AppError {
  return new AppError('validation', 400, {
    issues: [{ path: 'cursor', message: 'Invalid cursor' }],
  });
}

/**
 * The WHERE condition "rows that sort after the cursor", for a list sorted by a text column and
 * then by id: `.where(and(scope, afterCursor(clients.name, clients.id, cursor)))` with
 * `.orderBy(clients.name, clients.id)`. Undefined (no condition) on the first page. A cursor
 * whose key is not text was not handed out by such a list → `AppError('validation', 400)`.
 */
export function afterCursor(
  sortColumn: AnyColumn,
  idColumn: AnyColumn,
  cursor: Cursor | null,
): SQL | undefined {
  if (cursor === null) return undefined;
  if (typeof cursor.key !== 'string') throw invalidCursor();
  return or(gt(sortColumn, cursor.key), and(eq(sortColumn, cursor.key), gt(idColumn, cursor.id)));
}

/**
 * The WHERE condition "rows that sort after the cursor", for a list sorted newest first by a date
 * column and then by id, both descending: `.orderBy(desc(tasks.enteredStageAt), desc(tasks.id))`.
 * The cursor carries the date as its milliseconds (`pageResponse(..., (row) => row.at.getTime())`).
 * Undefined on the first page; a cursor whose key is not a number → `AppError('validation', 400)`.
 */
export function beforeCursorNewestFirst(
  dateColumn: AnyColumn,
  idColumn: AnyColumn,
  cursor: Cursor | null,
): SQL | undefined {
  if (cursor === null) return undefined;
  if (typeof cursor.key !== 'number') throw invalidCursor();
  const at = new Date(cursor.key);
  return or(lt(dateColumn, at), and(eq(dateColumn, at), lt(idColumn, cursor.id)));
}

/**
 * The sort key of a cursor handed out by a list sorted by a unique number (such as `events.seq`).
 * A cursor whose key is not a number was not handed out by such a list → `AppError('validation', 400)`.
 */
export function numericCursorKey(cursor: Cursor): number {
  if (typeof cursor.key !== 'number') throw invalidCursor();
  return cursor.key;
}

/**
 * The sort key of a cursor handed out by a list sorted by a text column (such as a position key).
 * A cursor whose key is not text was not handed out by such a list → `AppError('validation', 400)`.
 */
export function textCursorKey(cursor: Cursor): string {
  if (typeof cursor.key !== 'string') throw invalidCursor();
  return cursor.key;
}

/**
 * The sort key of a cursor handed out by a list sorted by several values at once, which the key
 * carries as JSON text (`JSON.stringify` of what `schema` reads). A cursor whose key is not such
 * text was not handed out by that list → `AppError('validation', 400)`.
 */
export function compositeCursorKey<Key>(cursor: Cursor, schema: z.ZodType<Key>): Key {
  if (typeof cursor.key !== 'string') throw invalidCursor();
  try {
    const parsed = schema.safeParse(JSON.parse(cursor.key));
    if (parsed.success) return parsed.data;
  } catch {
    // Not JSON: refused below.
  }
  throw invalidCursor();
}

/**
 * Reads `limit` and `cursor` from a query, raw or already checked by the route's schema; other
 * keys are ignored. A bad limit or a cursor we did not hand out → `AppError('validation', 400)`.
 */
export function parsePage(query: unknown): PageRequest {
  const parsed = pageQuery.safeParse(query);
  if (!parsed.success) throw validationError(parsed.error);
  const { limit, cursor } = parsed.data;
  return { limit, cursor: cursor === undefined ? null : decodeCursor(cursor) };
}

/**
 * Turns the rows read for a page into the response. Read `limit + 1` rows: the extra one only
 * says that a page follows and is not returned. `sortKey` gives a row's sort key; leave it out for
 * a list sorted by id alone (the cursor then carries a null key).
 */
export function pageResponse<T extends { id: string }>(
  rows: readonly T[],
  limit: number,
  sortKey: (row: T) => CursorKey = () => null,
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ key: sortKey(last), id: last.id }) : null;
  return { items, nextCursor };
}
