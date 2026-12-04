// Migration 0039 (the company's e-mail gateway) against a populated database at the schema before
// it, as a real installation would meet it: existing companies have no settings yet, a row saved
// afterwards reads back with readable columns, no report view exposes the encrypted password,
// and running the migration again changes nothing.
// Raw inserts are the allowed exception to "every write goes through a command": they build the
// old database and stand in for rows the commands would write.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_EMAIL_SETTINGS = '0038_remove_profile_details';

let db: Db;
let drop: () => Promise<void>;

const companyId = newId();

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_EMAIL_SETTINGS));
  await db.execute(
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${companyId}, 'Acme', 'America/Sao_Paulo', '2026-11-01 09:00:00', '2026-11-01 09:00:00')`,
  );
  await runMigrations(db);
});

afterAll(async () => {
  await drop?.();
});

test('an existing company has no e-mail settings until an admin saves them', async () => {
  const rows = await queryRows(db, sql`SELECT * FROM company_email_settings`);

  expect(rows).toEqual([]);
});

test('saved settings read back in readable columns, the security by name', async () => {
  await db.execute(
    sql`INSERT INTO company_email_settings (company_id, is_enabled, smtp_host, smtp_port,
          smtp_security, smtp_username, smtp_password_encrypted, sender_name, sender_address,
          reply_to_address, created_at, updated_at)
        VALUES (${companyId}, true, 'smtp.empresa.com', 587, 'starttls', 'rr@empresa.com',
          'v1.aaaa.bbbb.cccc', 'RR', 'nao-responda@empresa.com', NULL,
          '2026-11-29 10:00:00', '2026-11-29 10:00:00')`,
  );

  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT smtp_host, smtp_port, smtp_security, sender_name, sender_address
        FROM company_email_settings`,
  );
  expect(rows).toEqual([
    {
      smtp_host: 'smtp.empresa.com',
      smtp_port: 587,
      smtp_security: 'starttls',
      sender_name: 'RR',
      sender_address: 'nao-responda@empresa.com',
    },
  ]);
  await expect(
    db.execute(sql`UPDATE company_email_settings SET smtp_security = 'tls'`),
  ).rejects.toThrow();
});

test('no report view reads the e-mail settings, so the encrypted password stays out of reports', async () => {
  const rows = await queryRows<{ name: string }>(
    db,
    sql`SELECT TABLE_NAME AS name FROM information_schema.VIEWS
        WHERE TABLE_SCHEMA = DATABASE() AND VIEW_DEFINITION LIKE '%company_email_settings%'`,
  );

  expect(rows).toEqual([]);
});

test('running the e-mail settings migration again changes nothing', async () => {
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);

  await runMigrations(db);

  const [count] = await queryRows<{ count: number }>(
    db,
    sql`SELECT COUNT(*) AS count FROM company_email_settings`,
  );
  expect(count!.count).toBe(1);
});
