// The .sql file a person picks or drops into the custom report editor, read as text. Only .sql
// files, and no larger than the API takes (CUSTOM_REPORT_SQL_MAX characters).
import { CUSTOM_REPORT_SQL_MAX } from '@rr/shared';

/** Why a file was not read, as the i18n key under `reports.custom.file`. */
export type SqlFileProblem = 'notSql' | 'tooLarge' | 'empty' | 'unreadable';

export type SqlFileReading = { sql: string } | { problem: SqlFileProblem };

/** UTF-8 takes at most four bytes a character: a larger file cannot fit, unread. */
const MAX_FILE_BYTES = CUSTOM_REPORT_SQL_MAX * 4;

export async function readSqlFile(file: File): Promise<SqlFileReading> {
  if (!file.name.toLowerCase().endsWith('.sql')) return { problem: 'notSql' };
  if (file.size > MAX_FILE_BYTES) return { problem: 'tooLarge' };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { problem: 'unreadable' };
  }
  // Editors often start a UTF-8 file with a byte order mark; it is not part of the SQL.
  const sql = text.replace(/^\uFEFF/, '');
  if (sql.length > CUSTOM_REPORT_SQL_MAX) return { problem: 'tooLarge' };
  if (sql.trim() === '') return { problem: 'empty' };
  return { sql };
}
