-- "Conta na capacidade do sprint" (owner, 2026-12-04): a participant may be left out of the
-- sprint's capacity and stay in the sprint, as a QA person who only tests is not development hours.
-- Off, their hours leave the sprint's capacity and their work is summed apart
-- (apps/api/src/capacity/capacity-groups.ts). Every participant counts until someone says not.
-- report_sprint_participants gains the column at the end (CREATE OR REPLACE only adds there, and
-- it keeps the spreadsheet reader's grant).
ALTER TABLE "sprint_participants" ADD COLUMN "is_counted_in_capacity" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_sprint_participants" AS
SELECT
  b.name AS board,
  u.name AS person,
  c.name AS company_name,
  CASE WHEN u.is_active THEN 'Sim' ELSE 'Não' END AS is_active,
  p.board_id,
  p.user_id,
  p.company_id,
  CASE WHEN p.is_counted_in_capacity THEN 'Sim' ELSE 'Não' END AS is_counted_in_capacity
FROM sprint_participants AS p
JOIN boards AS b ON b.id = p.board_id AND b.company_id = p.company_id
JOIN users AS u ON u.id = p.user_id AND u.company_id = p.company_id
JOIN companies AS c ON c.id = p.company_id;
