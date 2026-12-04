-- Automações › Criar em outro quadro (docs/design/automations/cross-board-chain.md, approved by the
-- owner 2026-12-03): board rules that create a task on another board (the current sprint of a
-- family of boards, or a fixed board) when a task enters one of their columns, the log of their
-- runs, and Planejamento, the hours planning agreed per type on the source task. Views:
-- report_board_automations, report_board_automation_runs and report_planned_estimates (planned
-- hours next to the hours spent on the tasks created from them).
CREATE TYPE "public"."board_automation_runs_outcome" AS ENUM('created', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."board_automation_runs_skip_reason" AS ENUM('no_target_board', 'not_allowed', 'not_visible', 'missing_estimate', 'loop_stopped', 'failed');--> statement-breakpoint
CREATE TYPE "public"."board_automations_missing_estimate_policy" AS ENUM('create_and_warn', 'skip_and_warn');--> statement-breakpoint
CREATE TYPE "public"."board_automations_target_mode" AS ENUM('current_sprint', 'fixed_board');--> statement-breakpoint
ALTER TYPE "public"."notifications_kind" ADD VALUE 'board_automation_created';--> statement-breakpoint
ALTER TYPE "public"."notifications_kind" ADD VALUE 'board_automation_missing_estimate';--> statement-breakpoint
ALTER TYPE "public"."notifications_kind" ADD VALUE 'board_automation_not_created';--> statement-breakpoint
CREATE TABLE "board_automation_runs" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"automation_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"trigger_event_id" char(26) COLLATE rr_ci NOT NULL,
	"outcome" "board_automation_runs_outcome" NOT NULL,
	"skip_reason" "board_automation_runs_skip_reason",
	"created_task_id" char(26) COLLATE rr_ci,
	"target_board_id" char(26) COLLATE rr_ci,
	"missing_estimate_count" integer DEFAULT 0 NOT NULL,
	"ran_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "board_automation_runs_once_unique" UNIQUE("automation_id","trigger_event_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "board_automations" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"board_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(120) COLLATE rr_ci NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"trigger_stage_id" char(26) COLLATE rr_ci NOT NULL,
	"task_type_id" char(26) COLLATE rr_ci,
	"target_mode" "board_automations_target_mode" NOT NULL,
	"target_name_stem" varchar(120) COLLATE rr_ci,
	"target_board_id" char(26) COLLATE rr_ci,
	"created_type_id" char(26) COLLATE rr_ci NOT NULL,
	"missing_estimate_policy" "board_automations_missing_estimate_policy" DEFAULT 'create_and_warn' NOT NULL,
	"saved_by" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "board_automations_current_sprint_stem_check" CHECK ("board_automations"."target_mode" <> 'current_sprint' OR "board_automations"."target_name_stem" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "task_planned_estimates" (
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"task_type_id" char(26) COLLATE rr_ci NOT NULL,
	"estimate_minutes" integer NOT NULL,
	"set_by" char(26) COLLATE rr_ci NOT NULL,
	"set_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_planned_estimates_task_id_task_type_id_pk" PRIMARY KEY("task_id","task_type_id"),
	CONSTRAINT "task_planned_estimates_minutes_check" CHECK ("task_planned_estimates"."estimate_minutes" > 0)
);
--> statement-breakpoint
ALTER TABLE "board_automation_runs" ADD CONSTRAINT "board_automation_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automation_runs" ADD CONSTRAINT "board_automation_runs_automation_id_board_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."board_automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automation_runs" ADD CONSTRAINT "board_automation_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automation_runs" ADD CONSTRAINT "board_automation_runs_created_task_id_tasks_id_fk" FOREIGN KEY ("created_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automation_runs" ADD CONSTRAINT "board_automation_runs_target_board_id_boards_id_fk" FOREIGN KEY ("target_board_id") REFERENCES "public"."boards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automations" ADD CONSTRAINT "board_automations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automations" ADD CONSTRAINT "board_automations_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automations" ADD CONSTRAINT "board_automations_trigger_stage_id_board_stages_id_fk" FOREIGN KEY ("trigger_stage_id") REFERENCES "public"."board_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automations" ADD CONSTRAINT "board_automations_task_type_id_task_types_id_fk" FOREIGN KEY ("task_type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automations" ADD CONSTRAINT "board_automations_target_board_id_boards_id_fk" FOREIGN KEY ("target_board_id") REFERENCES "public"."boards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automations" ADD CONSTRAINT "board_automations_created_type_id_task_types_id_fk" FOREIGN KEY ("created_type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_automations" ADD CONSTRAINT "board_automations_saved_by_users_id_fk" FOREIGN KEY ("saved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD CONSTRAINT "task_planned_estimates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD CONSTRAINT "task_planned_estimates_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD CONSTRAINT "task_planned_estimates_task_type_id_task_types_id_fk" FOREIGN KEY ("task_type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_estimates" ADD CONSTRAINT "task_planned_estimates_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_automation_runs_automation_ran_idx" ON "board_automation_runs" USING btree ("automation_id","ran_at");--> statement-breakpoint
CREATE INDEX "board_automation_runs_task_id_idx" ON "board_automation_runs" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "board_automation_runs_created_task_id_idx" ON "board_automation_runs" USING btree ("created_task_id");--> statement-breakpoint
CREATE INDEX "board_automation_runs_target_board_id_idx" ON "board_automation_runs" USING btree ("target_board_id");--> statement-breakpoint
CREATE INDEX "board_automations_trigger_stage_idx" ON "board_automations" USING btree ("trigger_stage_id","is_enabled");--> statement-breakpoint
CREATE INDEX "board_automations_board_id_idx" ON "board_automations" USING btree ("board_id");--> statement-breakpoint
CREATE INDEX "board_automations_target_board_id_idx" ON "board_automations" USING btree ("target_board_id");--> statement-breakpoint
CREATE INDEX "task_planned_estimates_task_type_id_idx" ON "task_planned_estimates" USING btree ("task_type_id");
--> statement-breakpoint
-- PostgreSQL does not index foreign keys by itself; these keep deletes of the referenced rows fast.
CREATE INDEX "board_automations_company_id_idx" ON "board_automations" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "board_automation_runs_company_id_idx" ON "board_automation_runs" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "task_planned_estimates_company_id_idx" ON "task_planned_estimates" USING btree ("company_id");
--> statement-breakpoint
-- One row per board rule, as people would read it: where it watches, what it creates and where.
-- Enum values added above cannot be used as values in this same transaction, so the views compare
-- text (target_mode::text) instead.
CREATE VIEW "report_board_automations" AS
SELECT
  company.name AS company,
  board.name AS board,
  automation.name AS automation,
  CASE WHEN automation.is_enabled THEN 'Sim' ELSE 'Não' END AS is_enabled,
  trigger_stage.name AS trigger_column,
  task_type.name AS task_type_condition,
  CASE automation.target_mode::text
    WHEN 'current_sprint' THEN 'Sprint atual'
    ELSE 'Quadro fixo'
  END AS target,
  automation.target_name_stem AS target_board_names,
  target_board.name AS target_board,
  created_type.name AS created_task_type,
  CASE automation.missing_estimate_policy::text
    WHEN 'create_and_warn' THEN 'Criar mesmo assim e avisar'
    ELSE 'Não criar e avisar'
  END AS when_estimate_missing,
  saver.name AS saved_by,
  automation.created_at AT TIME ZONE company.time_zone AS created_at,
  automation.updated_at AT TIME ZONE company.time_zone AS updated_at,
  automation.id AS automation_id,
  automation.company_id,
  automation.board_id,
  automation.target_board_id
FROM board_automations AS automation
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = automation.company_id
JOIN boards AS board ON board.id = automation.board_id
JOIN board_stages AS trigger_stage ON trigger_stage.id = automation.trigger_stage_id
JOIN task_types AS created_type ON created_type.id = automation.created_type_id
JOIN users AS saver ON saver.id = automation.saved_by
LEFT JOIN task_types AS task_type ON task_type.id = automation.task_type_id
LEFT JOIN boards AS target_board ON target_board.id = automation.target_board_id;
--> statement-breakpoint
-- One row per time a board rule ran for a task: the task created, or why nothing was.
CREATE VIEW "report_board_automation_runs" AS
SELECT
  company.name AS company,
  board.name AS board,
  automation.name AS automation,
  task.number AS task_number,
  task.title AS task_title,
  CASE run.outcome::text WHEN 'created' THEN 'Criou' ELSE 'Não criou' END AS outcome,
  CASE run.skip_reason::text
    WHEN 'no_target_board' THEN 'Sem quadro de destino'
    WHEN 'not_allowed' THEN 'Sem permissão'
    WHEN 'not_visible' THEN 'Quem salvou não vê a tarefa'
    WHEN 'missing_estimate' THEN 'Faltou estimativa do planejamento'
    WHEN 'loop_stopped' THEN 'Parada contra laço'
    WHEN 'failed' THEN 'Erro'
  END AS problem,
  created_task.number AS created_task_number,
  target_board.name AS target_board,
  run.missing_estimate_count,
  run.ran_at AT TIME ZONE company.time_zone AS ran_at,
  run.id AS run_id,
  run.automation_id,
  run.task_id,
  run.created_task_id,
  run.trigger_event_id,
  run.company_id
FROM board_automation_runs AS run
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = run.company_id
JOIN board_automations AS automation ON automation.id = run.automation_id
JOIN boards AS board ON board.id = automation.board_id
JOIN tasks AS task ON task.id = run.task_id
LEFT JOIN tasks AS created_task ON created_task.id = run.created_task_id
LEFT JOIN boards AS target_board ON target_board.id = run.target_board_id;
--> statement-breakpoint
-- One row per planned estimate (Planejamento): the hours planning agreed for a type on a task, next
-- to the tasks of that type created from it (the task a board rule created, and its follow-ups) and
-- the hours spent on them so far.
CREATE VIEW "report_planned_estimates" AS
SELECT
  company.name AS company,
  board.name AS board,
  task.number AS task_number,
  task.title AS task_title,
  task_type.name AS planned_task_type,
  CAST(planned.estimate_minutes / 60.0 AS DECIMAL(10, 2)) AS planned_hours,
  created.task_numbers AS created_task_numbers,
  created.worked_hours,
  setter.name AS set_by,
  planned.set_at AT TIME ZONE company.time_zone AS set_at,
  planned.task_id,
  planned.task_type_id,
  planned.company_id
FROM task_planned_estimates AS planned
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = planned.company_id
JOIN tasks AS task ON task.id = planned.task_id
JOIN boards AS board ON board.id = task.board_id
JOIN task_types AS task_type ON task_type.id = planned.task_type_id
JOIN users AS setter ON setter.id = planned.set_by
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
