-- Tarefas encadeadas per task (owner request 2026-12-10: "a per task option, set a stage ongoing
-- and remove/add stage"). On one task, without changing its type or the board's chain:
-- * a step can be Contínua: `task_followups.is_ongoing` for a step of the task's own chain,
--   `task_planned_estimates.is_ongoing` for one a board rule will create. Its task is created as
--   Contínua, with no hours, so it has neither a maximum duration nor planned hours.
-- * the steps a board rule will create can be removed, added and moved: `task_planned_steps`
--   holds them in order once changed on the task (no rows: the rule's and the target board's).
--   The task's own chain changes in `task_followups` itself.
-- Views: report_task_followups and report_planned_estimates gain `is_ongoing`; report_planned_steps
-- lists the changed steps.
CREATE TABLE "task_planned_steps" (
	"company_id" char(26) COLLATE "C" NOT NULL,
	"task_id" char(26) COLLATE "C" NOT NULL,
	"automation_id" char(26) COLLATE "C" NOT NULL,
	"position" integer NOT NULL,
	"task_type_id" char(26) COLLATE "C" NOT NULL,
	"set_by" char(26) COLLATE "C" NOT NULL,
	"set_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_planned_steps_task_id_automation_id_position_pk" PRIMARY KEY("task_id","automation_id","position"),
	CONSTRAINT "task_planned_steps_type_unique" UNIQUE("task_id","automation_id","task_type_id"),
	CONSTRAINT "task_planned_steps_position_check" CHECK ("task_planned_steps"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "task_planned_estimates" DROP CONSTRAINT "task_planned_estimates_has_plan_check";--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD COLUMN "is_ongoing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task_followups" ADD COLUMN "is_ongoing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task_planned_steps" ADD CONSTRAINT "task_planned_steps_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_steps" ADD CONSTRAINT "task_planned_steps_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_steps" ADD CONSTRAINT "task_planned_steps_automation_id_board_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."board_automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_steps" ADD CONSTRAINT "task_planned_steps_task_type_id_task_types_id_fk" FOREIGN KEY ("task_type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_steps" ADD CONSTRAINT "task_planned_steps_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_planned_steps_automation_id_idx" ON "task_planned_steps" USING btree ("automation_id");--> statement-breakpoint
CREATE INDEX "task_planned_steps_task_type_id_idx" ON "task_planned_steps" USING btree ("task_type_id");--> statement-breakpoint
CREATE INDEX "task_planned_steps_company_id_idx" ON "task_planned_steps" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD CONSTRAINT "task_planned_estimates_ongoing_without_estimate_check" CHECK (NOT ("task_planned_estimates"."is_ongoing" AND "task_planned_estimates"."estimate_minutes" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD CONSTRAINT "task_planned_estimates_has_plan_check" CHECK ("task_planned_estimates"."estimate_minutes" IS NOT NULL OR "task_planned_estimates"."planned_assignee_id" IS NOT NULL OR "task_planned_estimates"."is_ongoing");--> statement-breakpoint
ALTER TABLE "task_followups" ADD CONSTRAINT "task_followups_ongoing_without_duration_check" CHECK (NOT ("task_followups"."is_ongoing" AND "task_followups"."max_duration_minutes" IS NOT NULL));--> statement-breakpoint
DROP VIEW "report_task_followups";--> statement-breakpoint
-- One row per step and round of a chain, before its task is created too, with the person planning
-- picked for it (empty for any chain no board rule created) and whether it is Contínua.
CREATE VIEW "report_task_followups" AS
SELECT
  main.number AS main_task_number,
  main.title AS main_task_title,
  item.round AS chain_round,
  item.position + 1 AS step_number,
  kind.name AS task_type_name,
  item.planned_title,
  CAST(item.max_duration_minutes AS DOUBLE PRECISION) / NULLIF(60.0, 0) AS maximum_duration_hours,
  CASE WHEN item.is_ongoing THEN 'Sim' ELSE 'Não' END AS is_ongoing,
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
--> statement-breakpoint
DROP VIEW "report_planned_estimates";--> statement-breakpoint
-- One row per planned step (Planejamento): the hours and the person planning agreed for a type on a
-- task, or that it is Contínua, next to the tasks of that type created from it (the task a board
-- rule created, and its follow-ups) and the hours spent on them so far.
CREATE VIEW "report_planned_estimates" AS
SELECT
  company.name AS company,
  board.name AS board,
  task.number AS task_number,
  task.title AS task_title,
  task_type.name AS planned_task_type,
  CAST(planned.estimate_minutes / 60.0 AS DECIMAL(10, 2)) AS planned_hours,
  CASE WHEN planned.is_ongoing THEN 'Sim' ELSE 'Não' END AS is_ongoing,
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
-- One row per task a board rule will create from a task whose steps were changed on it, in order:
-- step 1 is the rule's own task, the next ones its chain. Tasks whose steps are the rule's own have
-- no rows here.
CREATE VIEW "report_planned_steps" AS
SELECT
  company.name AS company,
  board.name AS board,
  task.number AS task_number,
  task.title AS task_title,
  automation.name AS automation,
  step.position + 1 AS step_number,
  task_type.name AS planned_task_type,
  setter.name AS set_by,
  step.set_at AT TIME ZONE company.time_zone AS set_at,
  step.task_id,
  step.automation_id,
  step.task_type_id,
  step.company_id
FROM task_planned_steps AS step
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = step.company_id
JOIN tasks AS task ON task.id = step.task_id
JOIN boards AS board ON board.id = task.board_id
JOIN board_automations AS automation ON automation.id = step.automation_id
JOIN task_types AS task_type ON task_type.id = step.task_type_id
JOIN users AS setter ON setter.id = step.set_by;
