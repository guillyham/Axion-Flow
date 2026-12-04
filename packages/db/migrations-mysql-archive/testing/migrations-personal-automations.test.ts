// Upgrade a populated pre-automation database and replay safely without losing personal rules.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { databaseAtMigration } from './migration-testing.js';
import { runMigrations } from './migrate.js';

let db: Db;
let drop: () => Promise<void>;
const ids = {
  company: newId(),
  profile: newId(),
  user: newId(),
  tag: newId(),
  rule: newId(),
  action: newId(),
};
beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration('0049_description_requirements'));
  await db.execute(
    sql`INSERT INTO companies (id,name,timezone,created_at,updated_at) VALUES (${ids.company},'Existing company','America/Sao_Paulo','2026-12-01','2026-12-01')`,
  );
  await db.execute(
    sql`INSERT INTO permission_profiles (id,company_id,name,built_in_role,created_at,updated_at) VALUES (${ids.profile},${ids.company},'Member','member','2026-12-01','2026-12-01')`,
  );
  await db.execute(
    sql`INSERT INTO users (id,company_id,username,name,role,profile_id,is_active,locale,created_at,updated_at) VALUES (${ids.user},${ids.company},'existing','Existing user','member',${ids.profile},true,'pt-BR','2026-12-01','2026-12-01')`,
  );
  await db.execute(
    sql`INSERT INTO tags (id,company_id,name,is_archived,created_at,updated_at) VALUES (${ids.tag},${ids.company},'Existing tag',false,'2026-12-01','2026-12-01')`,
  );
  await runMigrations(db);
});
afterAll(async () => {
  await drop?.();
});
test('the upgrade keeps existing people and tags and exposes the new report view', async () => {
  expect(await queryRows(db, sql`SELECT name FROM users WHERE id=${ids.user}`)).toEqual([
    { name: 'Existing user' },
  ]);
  expect(await queryRows(db, sql`SELECT name FROM tags WHERE id=${ids.tag}`)).toEqual([
    { name: 'Existing tag' },
  ]);
  expect(await queryRows(db, sql`SELECT * FROM report_personal_automations`)).toEqual([]);
});
test('a forced replay keeps stored rules, ordered actions, and tag links intact', async () => {
  await db.execute(
    sql`INSERT INTO personal_automations (id,company_id,user_id,name,description,is_enabled,\`trigger\`,created_at,updated_at) VALUES (${ids.rule},${ids.company},${ids.user},'My rule','',true,'timer_started','2026-12-02','2026-12-02')`,
  );
  await db.execute(
    sql`INSERT INTO personal_automation_actions (id,automation_id,position,kind) VALUES (${ids.action},${ids.rule},0,'add_tags')`,
  );
  await db.execute(
    sql`INSERT INTO personal_automation_action_tags (action_id,tag_id) VALUES (${ids.action},${ids.tag})`,
  );
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);
  await runMigrations(db);
  await runMigrations(db);
  expect(
    await queryRows(
      db,
      sql`SELECT automation, person, tag, action_order FROM report_personal_automations`,
    ),
  ).toEqual([
    { automation: 'My rule', person: 'Existing user', tag: 'Existing tag', action_order: 1 },
  ]);
});
