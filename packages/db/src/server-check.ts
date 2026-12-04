// Refuse another engine or a too-old PostgreSQL before migrations or application startup.
// Any release from 17 on is accepted, so each installation can choose its own recent version.
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';

export const OLDEST_SUPPORTED_POSTGRESQL_MAJOR = 17;

export class UnsupportedServerError extends Error {
  readonly found: string;
  constructor(found: string) {
    super(`PostgreSQL ${OLDEST_SUPPORTED_POSTGRESQL_MAJOR} or newer required, found ${found}`);
    this.name = 'UnsupportedServerError';
    this.found = found;
  }
}
export async function assertServerSupported(db: Db): Promise<void> {
  const rows = await queryRows<{ version: string; encoding: string }>(
    db,
    sql`SELECT current_setting('server_version_num') AS version, current_setting('server_encoding') AS encoding`,
  );
  const version = String(rows[0]?.version ?? 'unknown');
  // server_version_num is major * 10000 + minor, for example 170012 or 180001.
  const major = Math.floor(Number(version) / 10000);
  const isSupported = Number.isFinite(major) && major >= OLDEST_SUPPORTED_POSTGRESQL_MAJOR;
  if (!isSupported) throw new UnsupportedServerError(version);
  if (rows[0]?.encoding !== 'UTF8') throw new Error('PostgreSQL database encoding must be UTF8');
}
