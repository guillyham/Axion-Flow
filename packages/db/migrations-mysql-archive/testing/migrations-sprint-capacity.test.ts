// Upgrade a populated personal-automation database; existing boards remain ordinary boards until explicitly enabled.
import { readFileSync } from 'node:fs';
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { databaseAtMigration } from './migration-testing.js';
import { runMigrations } from './migrate.js';
import { queryRows, type Db } from './client.js';
let db: Db;
let drop: () => Promise<void>;
const company = newId(),
  board = newId(),
  profile = newId(),
  person = newId(),
  stage = newId(),
  task = newId(),
  personalRule = newId(),
  personalAction = newId(),
  tag = newId();
beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration('0051_personal_automations'));
  await db.execute(
    sql`INSERT INTO companies (id,name,timezone,created_at,updated_at) VALUES (${company},'Capacity company','America/Sao_Paulo',NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO permission_profiles (id,company_id,name,built_in_role,created_at,updated_at) VALUES (${profile},${company},'Admin','admin',NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO users (id,company_id,profile_id,name,username,role,created_at,updated_at) VALUES (${person},${company},${profile},'Alice',${person.toLowerCase()},'admin',NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO boards (id,company_id,name,sprint_starts_on,sprint_ends_on,created_at,updated_at) VALUES (${board},${company},'Existing sprint dates','2026-11-02','2026-11-15',NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO board_members (board_id,user_id,company_id,is_admin,created_at,updated_at) VALUES (${board},${person},${company},true,NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO board_stages (id,board_id,company_id,name,position,is_fixed,created_at,updated_at) VALUES (${stage},${board},${company},'Backlog','a0',true,NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO tasks (id,company_id,number,title,board_id,stage_id,position,estimate_minutes,created_at,updated_at) VALUES (${task},${company},1,'Existing estimate',${board},${stage},'a0',600,NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO task_assignees (task_id,user_id,position,created_at) VALUES (${task},${person},0,NOW())`,
  );
  await db.execute(
    sql`INSERT INTO tags (id,company_id,name,is_archived,created_at,updated_at) VALUES (${tag},${company},'Existing automation tag',false,NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO personal_automations (id,company_id,user_id,name,description,is_enabled,\`trigger\`,created_at,updated_at) VALUES (${personalRule},${company},${person},'Existing personal rule','',true,'timer_started',NOW(),NOW())`,
  );
  await db.execute(
    sql`INSERT INTO personal_automation_actions (id,automation_id,position,kind) VALUES (${personalAction},${personalRule},0,'add_tags')`,
  );
  await db.execute(
    sql`INSERT INTO personal_automation_action_tags (action_id,tag_id) VALUES (${personalAction},${tag})`,
  );
  await runMigrations(db);
});
afterAll(async () => drop());
test('preserves previous rows and dates without enabling or backfilling old boards', async () => {
  const [row] = await queryRows<{ is_sprint: number; estimate_minutes: number }>(
    db,
    sql`SELECT b.is_sprint,t.estimate_minutes FROM boards b JOIN tasks t ON t.board_id=b.id WHERE b.id=${board}`,
  );
  expect(Number(row!.is_sprint)).toBe(0);
  expect(row!.estimate_minutes).toBe(600);
  expect(
    await queryRows(db, sql`SELECT * FROM report_sprint_capacity WHERE board_id=${board}`),
  ).toEqual([]);
});
test('readable view agrees with explicit participants, holidays and full assignment allocation', async () => {
  expect(await queryRows(db, sql`SELECT * FROM sprint_participants`)).toEqual([]);
  await db.execute(
    sql`INSERT INTO sprint_participants (board_id,user_id,company_id,created_at) VALUES (${board},${person},${company},NOW())`,
  );
  await db.execute(sql`UPDATE boards SET is_sprint=true WHERE id=${board}`);
  await db.execute(
    sql`INSERT INTO holidays (id,company_id,name,holiday_on,is_annual,created_at,updated_at) VALUES (${newId()},${company},'Company Wednesday','2020-11-04',true,NOW(),NOW())`,
  );
  const [row] = await queryRows<{
    capacity_hours: string;
    allocated_hours: string;
    free_hours: string;
  }>(
    db,
    sql`SELECT capacity_hours,allocated_hours,free_hours FROM report_sprint_capacity WHERE board_id=${board}`,
  );
  expect(Number(row!.capacity_hours)).toBe(72);
  expect(Number(row!.allocated_hours)).toBe(10);
  expect(Number(row!.free_hours)).toBe(62);
  expect(
    await queryRows(db, sql`SELECT * FROM report_team_task_types WHERE company_id=${company}`),
  ).toEqual([]);
});

test('a forced replay preserves existing rows and capacity views', async () => {
  const journal = JSON.parse(
    readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8'),
  ) as { entries: { tag: string; when: number }[] };
  const capacityMigration = journal.entries.find((entry) => entry.tag === '0052_sprint_capacity')!;
  await db.execute(
    sql`DELETE FROM __drizzle_migrations WHERE created_at >= ${capacityMigration.when}`,
  );
  await runMigrations(db);
  await runMigrations(db);
  const [row] = await queryRows<{ free_hours: string }>(
    db,
    sql`SELECT free_hours FROM report_sprint_capacity WHERE board_id=${board}`,
  );
  expect(Number(row!.free_hours)).toBe(62);
  expect(
    await queryRows(
      db,
      sql`SELECT automation,tag FROM report_personal_automations WHERE automation_id=${personalRule}`,
    ),
  ).toEqual([{ automation: 'Existing personal rule', tag: 'Existing automation tag' }]);
});
