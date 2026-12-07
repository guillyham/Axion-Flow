// Provision a dedicated PostgreSQL spreadsheet login with SELECT on the report views only.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client, escapeIdentifier, escapeLiteral } from 'pg';
export const REPORT_READER_SQL_PATH = fileURLToPath(
  new URL('../sql/report-reader.sql', import.meta.url),
);
export const DEFAULT_REPORT_READER_USER = 'rr_report_reader';
export const MIN_REPORT_READER_PASSWORD_LENGTH = 12;
export type ReportReaderOptions = { databaseUrl: string; password: string; user?: string };
/**
 * What one spreadsheet or custom-report session may use, so a heavy query cannot fill the memory
 * or the disk of a small server (2 CPUs, 4 GB) or take every connection. The app's custom reports
 * use at most four connections per API process; the rest are for spreadsheets. temp_file_limit
 * can be changed only by a superuser, so the role cannot lift it; the others it can raise for its
 * own session (docs/database.md, "Limites").
 */
export const REPORT_READER_CONNECTION_LIMIT = 10;
export const REPORT_READER_SETTINGS = {
  statement_timeout: '60s',
  work_mem: '16MB',
  temp_file_limit: '1GB',
  idle_in_transaction_session_timeout: '10min',
} as const;
export function reportReaderStatements(script = readFileSync(REPORT_READER_SQL_PATH, 'utf8')) {
  return script
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((text) => text.trim())
    .filter(Boolean);
}
export async function setUpReportReader(options: ReportReaderOptions): Promise<void> {
  if (options.password.length < MIN_REPORT_READER_PASSWORD_LENGTH)
    throw new Error(
      `The report reader's password must have at least ${MIN_REPORT_READER_PASSWORD_LENGTH} characters`,
    );
  const user = options.user ?? DEFAULT_REPORT_READER_USER;
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(user))
    throw new Error('The report reader must have a simple lowercase PostgreSQL role name');
  const identifier = escapeIdentifier(user);
  const connection = new Client({ connectionString: options.databaseUrl });
  await connection.connect();
  try {
    await connection.query('BEGIN');
    await connection.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'report-reader:' + user,
    ]);
    const existing = await connection.query(
      "SELECT oid, rolname, shobj_description(oid,'pg_authid') AS purpose FROM pg_roles WHERE rolname=$1",
      [user],
    );
    if (existing.rowCount && existing.rows[0].purpose !== 'Axion Flow spreadsheet reader')
      throw new Error(
        'This existing role is not an Axion Flow spreadsheet reader; choose a dedicated role',
      );
    if (!existing.rowCount) await connection.query(`CREATE ROLE ${identifier}`);
    await connection.query(
      `ALTER ROLE ${identifier} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD ${escapeLiteral(options.password)}`,
    );
    await connection.query(`COMMENT ON ROLE ${identifier} IS 'Axion Flow spreadsheet reader'`);
    const memberships = await connection.query(
      'SELECT parent.rolname FROM pg_auth_members membership JOIN pg_roles parent ON parent.oid=membership.roleid JOIN pg_roles member ON member.oid=membership.member WHERE member.rolname=$1',
      [user],
    );
    for (const parent of memberships.rows)
      await connection.query(`REVOKE ${escapeIdentifier(parent.rolname)} FROM ${identifier}`);
    for (const statement of reportReaderStatements())
      await connection.query(statement.replaceAll(':user', identifier));
    const database = (await connection.query('SELECT current_database() AS name')).rows[0]
      .name as string;
    await connection.query(
      `REVOKE ALL ON DATABASE ${escapeIdentifier(database)} FROM ${identifier}`,
    );
    await connection.query(
      `GRANT CONNECT ON DATABASE ${escapeIdentifier(database)} TO ${identifier}`,
    );
    await connection.query(`ALTER ROLE ${identifier} SET default_transaction_read_only=on`);
    await connection.query(
      `ALTER ROLE ${identifier} CONNECTION LIMIT ${REPORT_READER_CONNECTION_LIMIT}`,
    );
    for (const [setting, value] of Object.entries(REPORT_READER_SETTINGS))
      await connection.query(`ALTER ROLE ${identifier} SET ${setting} = ${escapeLiteral(value)}`);
    await connection.query('COMMIT');
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    await connection.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const databaseUrl = process.env.DATABASE_URL;
  const password = process.env.REPORT_READER_PASSWORD;
  if (!databaseUrl || !password) {
    console.error('DATABASE_URL and REPORT_READER_PASSWORD are required');
    process.exit(1);
  }
  const user = process.env.REPORT_READER_USER || DEFAULT_REPORT_READER_USER;
  try {
    await setUpReportReader({ databaseUrl, password, user });
    console.log(`The report reader ${user} can now read the report_* views.`);
  } catch {
    console.error(
      'Report reader setup failed. Check the dedicated role name, the password length, and that DATABASE_URL logs in as a superuser (the temporary-file limit needs one).',
    );
    process.exitCode = 1;
  }
}
