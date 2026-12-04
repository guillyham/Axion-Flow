// Keep substring matching insensitive to case/accents while LIKE uses a deterministic collation.
import { sql, type SQLWrapper } from 'drizzle-orm';
export function foldedLike(column: SQLWrapper, pattern: string) {
  return sql`(rr_fold(${column}) COLLATE "C") LIKE (rr_fold(${pattern}) COLLATE "C")`;
}
