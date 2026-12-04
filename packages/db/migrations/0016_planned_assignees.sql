-- Planejamento's person per step (owner, 2026-12-03): planning picks who will do each task a board
-- rule "Criar em outro quadro" creates, next to its hours. The person sits on the same row as the
-- hours, one row per planned step, so a spreadsheet reads the whole plan of a step at once; a row
-- may now have a person and no hours yet, never neither. When the rule creates its chain, each
-- step keeps the person in task_followups.planned_assignee_id until its task is created.
-- Views: report_planned_estimates and report_task_followups gain the person's name. They are
-- dropped and created again to keep that name next to the hours, so run `pnpm report-reader`
-- again afterwards to give the spreadsheet user back its access to them.
ALTER TABLE "task_planned_estimates" ALTER COLUMN "estimate_minutes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD COLUMN "planned_assignee_id" char(26) COLLATE "C";--> statement-breakpoint
ALTER TABLE "task_followups" ADD COLUMN "planned_assignee_id" char(26) COLLATE "C";--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD CONSTRAINT "task_planned_estimates_planned_assignee_id_users_id_fk" FOREIGN KEY ("planned_assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followups" ADD CONSTRAINT "task_followups_planned_assignee_id_users_id_fk" FOREIGN KEY ("planned_assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_planned_estimates_planned_assignee_id_idx" ON "task_planned_estimates" USING btree ("planned_assignee_id");--> statement-breakpoint
CREATE INDEX "task_followups_planned_assignee_id_idx" ON "task_followups" USING btree ("planned_assignee_id");--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD CONSTRAINT "task_planned_estimates_has_plan_check" CHECK ("task_planned_estimates"."estimate_minutes" IS NOT NULL OR "task_planned_estimates"."planned_assignee_id" IS NOT NULL);
--> statement-breakpoint
DROP VIEW "report_planned_estimates";
--> statement-breakpoint
-- One row per planned step (Planejamento): the hours and the person planning agreed for a type on a
-- task, next to the tasks of that type created from it (the task a board rule created, and its
-- follow-ups) and the hours spent on them so far.
CREATE VIEW "report_planned_estimates" AS
SELECT
  company.name AS company,
  board.name AS board,
  task.number AS task_number,
  task.title AS task_title,
  task_type.name AS planned_task_type,
  CAST(planned.estimate_minutes / 60.0 AS DECIMAL(10, 2)) AS planned_hours,
  planned_person.name AS planned_assignee,
  created.task_numbers AS created_task_numbers,
  created.worked_hours,
  setter.name AS set_by,
  planned.set_at AT TIME ZONE company.time_zone AS set_at,
  planned.task_id,
  planned.task_type_id,
  planned.planned_assignee_id,
  planned.company_id
FROM task_planned_estimates AS planned
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = planned.company_id
JOIN tasks AS task ON task.id = planned.task_id
JOIN boards AS board ON board.id = task.board_id
JOIN task_types AS task_type ON task_type.id = planned.task_type_id
JOIN users AS setter ON setter.id = planned.set_by
LEFT JOIN users AS planned_person ON planned_person.id = planned.planned_assignee_id
LEFT JOIN LATERAL (
  SELECT
    string_agg(made.number::text, ', ' ORDER BY made.number) AS task_numbers,
    CAST(COALESCE(SUM((
      SELECT SUM(
        CASE
          WHEN entry.source::text = 'timer' AND entry.ended_at IS NULL
          THEN COUNTED_TIMER_SECONDS(entry.user_id, entry.company_id, entry.started_at, CURRENT_TIMESTAMP)
          ELSE entry.duration_seconds
        END
      )
      FROM time_entries AS entry
      WHERE entry.task_id = made.id
    )), 0) / 3600.0 AS DECIMAL(10, 2)) AS worked_hours
  FROM tasks AS made
  WHERE made.type_id = planned.task_type_id
    AND (
      made.created_from_task_id = planned.task_id
      OR made.main_task_id IN (
        SELECT origin.id FROM tasks AS origin WHERE origin.created_from_task_id = planned.task_id
      )
    )
) AS created ON true;
--> statement-breakpoint
DROP VIEW "report_task_followups";
--> statement-breakpoint
-- One row per step and round of a chain, before its task is created too, with the person planning
-- picked for it (empty for any chain no board rule created).
CREATE VIEW "report_task_followups" AS
SELECT
  main.number AS main_task_number,
  main.title AS main_task_title,
  item.round AS chain_round,
  item.position + 1 AS step_number,
  kind.name AS task_type_name,
  item.planned_title,
  CAST(item.max_duration_minutes AS DOUBLE PRECISION) / NULLIF(60.0, 0) AS maximum_duration_hours,
  planned_person.name AS planned_assignee,
  created.number AS created_task_number,
  created.title AS created_task_title,
  item.company_id,
  item.task_id AS main_task_id,
  item.id AS followup_id,
  item.planned_assignee_id
FROM task_followups AS item
JOIN tasks AS main ON main.id = item.task_id
JOIN task_types AS kind ON kind.id = item.type_id
LEFT JOIN tasks AS created ON created.id = item.created_task_id
LEFT JOIN users AS planned_person ON planned_person.id = item.planned_assignee_id;
