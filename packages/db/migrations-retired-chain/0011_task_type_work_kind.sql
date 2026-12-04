-- The kind of work a task type is (owner request 2026-12-03): Implementação, Revisão or Teste. The
-- sprint's Capacidade draws each kind as its own coloured share, and test work is always apart
-- from the sprint's hours. Null is no kind, which counts as before. Views: report_task_types (new)
-- and report_team_task_types (gains work_kind).
CREATE TYPE "public"."task_types_work_kind" AS ENUM('implementation', 'review', 'test');--> statement-breakpoint
ALTER TABLE "task_types" ADD COLUMN "work_kind" "task_types_work_kind";
--> statement-breakpoint
-- One row per task type, as people would read it. Enum values added above cannot be used as values
-- in this same transaction, so the views compare text (work_kind::text) instead.
CREATE VIEW "report_task_types" AS
SELECT
  company.name AS company,
  task_type.name AS task_type,
  task_type.short_name,
  CASE task_type.work_kind::text
    WHEN 'implementation' THEN 'Implementação'
    WHEN 'review' THEN 'Revisão'
    WHEN 'test' THEN 'Teste'
  END AS work_kind,
  CASE WHEN task_type.is_hidden THEN 'Sim' ELSE 'Não' END AS is_archived,
  CASE WHEN task_type.is_default THEN 'Sim' ELSE 'Não' END AS is_default,
  CAST(task_type.standard_effort_minutes / 60.0 AS DECIMAL(10, 2)) AS standard_effort_hours,
  task_type.color,
  task_type.id AS task_type_id,
  task_type.company_id
FROM task_types AS task_type
JOIN companies AS company ON company.id = task_type.company_id;
--> statement-breakpoint
-- The same columns as before, then the type's kind: CREATE OR REPLACE only adds at the end, and it
-- keeps the spreadsheet reader's grant.
CREATE OR REPLACE VIEW "report_team_task_types" AS
SELECT
  "t"."name" AS "team",
  "tt"."name" AS "task_type",
  "link"."team_id" AS "team_id",
  "link"."task_type_id" AS "task_type_id",
  "link"."company_id" AS "company_id",
  CASE "tt"."work_kind"::text
    WHEN 'implementation' THEN 'Implementação'
    WHEN 'review' THEN 'Revisão'
    WHEN 'test' THEN 'Teste'
  END AS "work_kind"
FROM "team_task_types" AS "link"
JOIN "teams" AS "t" ON "t"."id" = "link"."team_id"
JOIN "task_types" AS "tt" ON "tt"."id" = "link"."task_type_id";
