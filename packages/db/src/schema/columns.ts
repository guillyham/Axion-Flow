// Shared PostgreSQL column types: ICU text comparisons, byte-ordered positions and UTC instants.
import { newId } from '@rr/shared';
import { customType, timestamp } from 'drizzle-orm/pg-core';
export const ciChar = customType<{ data: string; config: { length: number } }>({
  dataType: (config) => `char(${config!.length}) COLLATE rr_ci`,
});
export const ciVarchar = customType<{ data: string; config: { length: number } }>({
  dataType: (config) => `varchar(${config!.length}) COLLATE rr_ci`,
});
export const ciText = customType<{ data: string }>({ dataType: () => 'text COLLATE rr_ci' });
/**
 * A list of words (`text[]`), compared as other text is. drizzle-kit prints this column in a
 * generated migration as `text COLLATE rr_ci[]`, which PostgreSQL refuses: fix the generated SQL
 * by hand to `text[] COLLATE rr_ci` (what the snapshot records), as 0023_backups.sql does.
 */
export const ciTextArray = customType<{ data: string[] }>({
  dataType: () => 'text[] COLLATE rr_ci',
});
/**
 * Ids compare by their bytes ("C"): they are upper-case ULIDs, so rr_ci's folding buys nothing,
 * and hashing through ICU made every join and grouping on ids 3–6× slower (migration
 * 0012_ids_collate_c). An id in another case does not match; inputs upper-case ids (idInput).
 */
export const byteChar = customType<{ data: string; config: { length: number } }>({
  dataType: (config) => `char(${config!.length}) COLLATE "C"`,
});
export const byteVarchar = customType<{ data: string; config: { length: number } }>({
  dataType: (config) => `varchar(${config!.length}) COLLATE "C"`,
});
export const id = () => byteChar('id', { length: 26 }).primaryKey().$defaultFn(newId);
export const ulid = (name: string) => byteChar(name, { length: 26 });
export const at = (name: string) =>
  timestamp(name, { mode: 'date', precision: 3, withTimezone: true });
export const timestamps = () => ({
  createdAt: at('created_at')
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: at('updated_at')
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date()),
});
export const position = customType<{ data: string }>({ dataType: () => 'varchar(64) COLLATE "C"' });
