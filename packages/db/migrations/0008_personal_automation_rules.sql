-- Automações, batch 1 (docs/superpowers/plans/2026-12-03-automations-batch-1.md): personal rules
-- get more triggers (with whose action starts them and a column), conditions (column, tag, urgency,
-- assignee, open or finished) and actions (move, assign, follow, urgency, due date, comment,
-- notify, play and pause). Rules now run in the worker, after commit, as their owner; each run is
-- logged in personal_automation_runs, and every event a run writes carries its automation_id so
-- that rules never react to rules. Views: report_personal_automations (rebuilt: one row per action,
-- and per tag for tag actions) and report_personal_automation_runs (new).
CREATE TYPE "public"."personal_automation_runs_outcome" AS ENUM('applied', 'unchanged', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."personal_automation_runs_skip_reason" AS ENUM('not_visible', 'not_allowed', 'column_rules', 'not_applicable', 'failed');--> statement-breakpoint
CREATE TYPE "public"."personal_automations_actor_scope" AS ENUM('me', 'others', 'anyone');--> statement-breakpoint
CREATE TYPE "public"."personal_automations_assignee_condition" AS ENUM('me', 'not_me');--> statement-breakpoint
CREATE TYPE "public"."personal_automations_delivery_condition" AS ENUM('open', 'finished');--> statement-breakpoint
CREATE TYPE "public"."personal_automations_tag_presence" AS ENUM('has', 'lacks');--> statement-breakpoint
CREATE TYPE "public"."personal_automations_urgency_condition" AS ENUM('urgent', 'not_urgent');--> statement-breakpoint
ALTER TYPE "public"."notifications_kind" ADD VALUE 'automation';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'move_to_stage';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'assign';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'unassign';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'follow';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'set_urgent';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'clear_urgent';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'set_due_date';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'add_comment';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'notify_me';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'start_timer';--> statement-breakpoint
ALTER TYPE "public"."personal_automation_actions_kind" ADD VALUE 'pause_timer';--> statement-breakpoint
ALTER TYPE "public"."personal_automations_trigger" ADD VALUE 'task_created';--> statement-breakpoint
ALTER TYPE "public"."personal_automations_trigger" ADD VALUE 'task_assigned_to_me';--> statement-breakpoint
ALTER TYPE "public"."personal_automations_trigger" ADD VALUE 'task_moved_to_stage';--> statement-breakpoint
ALTER TYPE "public"."personal_automations_trigger" ADD VALUE 'task_reopened';--> statement-breakpoint
ALTER TYPE "public"."personal_automations_trigger" ADD VALUE 'mentioned';--> statement-breakpoint
ALTER TYPE "public"."personal_automations_trigger" ADD VALUE 'comment_added';--> statement-breakpoint
CREATE TABLE "personal_automation_runs" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"automation_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"trigger_event_id" char(26) COLLATE rr_ci NOT NULL,
	"outcome" "personal_automation_runs_outcome" NOT NULL,
	"skip_reason" "personal_automation_runs_skip_reason",
	"skipped_action_count" integer NOT NULL,
	"ran_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "personal_automation_runs_once_unique" UNIQUE("automation_id","trigger_event_id","task_id")
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "automation_id" char(26) COLLATE rr_ci;--> statement-breakpoint
ALTER TABLE "personal_automation_actions" ADD COLUMN "stage_id" char(26) COLLATE rr_ci;--> statement-breakpoint
ALTER TABLE "personal_automation_actions" ADD COLUMN "user_id" char(26) COLLATE rr_ci;--> statement-breakpoint
ALTER TABLE "personal_automation_actions" ADD COLUMN "day_count" integer;--> statement-breakpoint
ALTER TABLE "personal_automation_actions" ADD COLUMN "comment_body" varchar(2000) COLLATE rr_ci;--> statement-breakpoint
ALTER TABLE "personal_automations" ADD COLUMN "actor_scope" "personal_automations_actor_scope" DEFAULT 'me' NOT NULL;--> statement-breakpoint
ALTER TABLE "personal_automations" ADD COLUMN "trigger_stage_id" char(26) COLLATE rr_ci;--> statement-breakpoint
ALTER TABLE "personal_automations" ADD COLUMN "stage_id" char(26) COLLATE rr_ci;--> statement-breakpoint
ALTER TABLE "personal_automations" ADD COLUMN "tag_id" char(26) COLLATE rr_ci;--> statement-breakpoint
ALTER TABLE "personal_automations" ADD COLUMN "tag_presence" "personal_automations_tag_presence";--> statement-breakpoint
ALTER TABLE "personal_automations" ADD COLUMN "urgency_condition" "personal_automations_urgency_condition";--> statement-breakpoint
ALTER TABLE "personal_automations" ADD COLUMN "assignee_condition" "personal_automations_assignee_condition";--> statement-breakpoint
ALTER TABLE "personal_automations" ADD COLUMN "delivery_condition" "personal_automations_delivery_condition";--> statement-breakpoint
ALTER TABLE "personal_automation_runs" ADD CONSTRAINT "personal_automation_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_automation_runs" ADD CONSTRAINT "personal_automation_runs_automation_id_personal_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."personal_automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_automation_runs" ADD CONSTRAINT "personal_automation_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "personal_automation_runs_automation_ran_idx" ON "personal_automation_runs" USING btree ("automation_id","ran_at");--> statement-breakpoint
-- PostgreSQL does not index foreign keys by itself; these keep deletes of the referenced rows fast.
CREATE INDEX "personal_automation_runs_company_id_idx" ON "personal_automation_runs" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "personal_automation_runs_task_id_idx" ON "personal_automation_runs" USING btree ("task_id");--> statement-breakpoint
ALTER TABLE "personal_automation_actions" ADD CONSTRAINT "personal_automation_actions_stage_id_board_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."board_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_automation_actions" ADD CONSTRAINT "personal_automation_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_automations" ADD CONSTRAINT "personal_automations_trigger_stage_id_board_stages_id_fk" FOREIGN KEY ("trigger_stage_id") REFERENCES "public"."board_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_automations" ADD CONSTRAINT "personal_automations_stage_id_board_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."board_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_automations" ADD CONSTRAINT "personal_automations_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "personal_automation_actions_stage_id_idx" ON "personal_automation_actions" USING btree ("stage_id");--> statement-breakpoint
CREATE INDEX "personal_automation_actions_user_id_idx" ON "personal_automation_actions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "personal_automations_trigger_idx" ON "personal_automations" USING btree ("company_id","trigger","is_enabled");--> statement-breakpoint
CREATE INDEX "personal_automations_trigger_stage_id_idx" ON "personal_automations" USING btree ("trigger_stage_id");--> statement-breakpoint
CREATE INDEX "personal_automations_stage_id_idx" ON "personal_automations" USING btree ("stage_id");--> statement-breakpoint
CREATE INDEX "personal_automations_tag_id_idx" ON "personal_automations" USING btree ("tag_id");
--> statement-breakpoint
-- Enum values added above cannot be used as values in this same transaction, so the views compare
-- text (trigger::text) instead.
DROP VIEW "report_personal_automations";
--> statement-breakpoint
-- One row per action of an automation, and one per tag for tag actions, as people would read a
-- rule in a spreadsheet. Empty columns are conditions or parameters the rule does not use.
CREATE VIEW "report_personal_automations" AS
SELECT
  company.name AS company,
  person.name AS person,
  automation.name AS automation,
  automation.description,
  CASE WHEN automation.is_enabled THEN 'Sim' ELSE 'Não' END AS is_enabled,
  CASE automation.trigger::text
    WHEN 'timer_started' THEN 'Ativar play'
    WHEN 'timer_paused' THEN 'Pausar play'
    WHEN 'task_delivered' THEN 'Entregar tarefa'
    WHEN 'task_aborted' THEN 'Abortar tarefa'
    WHEN 'task_created' THEN 'Criar tarefa'
    WHEN 'task_assigned_to_me' THEN 'Tarefa atribuída à pessoa'
    WHEN 'task_moved_to_stage' THEN 'Tarefa entrar na coluna'
    WHEN 'task_reopened' THEN 'Reabrir tarefa'
    WHEN 'mentioned' THEN 'Mencionarem a pessoa'
    ELSE 'Comentarem'
  END AS trigger_event,
  CASE automation.actor_scope::text
    WHEN 'me' THEN 'A própria pessoa'
    WHEN 'others' THEN 'Outra pessoa'
    ELSE 'Qualquer pessoa'
  END AS done_by,
  trigger_stage.name AS trigger_column,
  board.name AS board_condition,
  project.name AS project_condition,
  task_type.name AS task_type_condition,
  condition_stage.name AS column_condition,
  condition_tag.name AS tag_condition,
  CASE automation.tag_presence::text WHEN 'has' THEN 'Tem a tag' WHEN 'lacks' THEN 'Não tem a tag' END
    AS tag_condition_presence,
  CASE automation.urgency_condition::text WHEN 'urgent' THEN 'Urgente' WHEN 'not_urgent' THEN 'Não urgente' END
    AS urgency_condition,
  CASE automation.assignee_condition::text WHEN 'me' THEN 'É responsável' WHEN 'not_me' THEN 'Não é responsável' END
    AS assignee_condition,
  CASE automation.delivery_condition::text WHEN 'open' THEN 'Aberta' WHEN 'finished' THEN 'Entregue ou abortada' END
    AS delivery_condition,
  action.position + 1 AS action_order,
  CASE action.kind::text
    WHEN 'add_tags' THEN 'Adicionar tags'
    WHEN 'remove_tags' THEN 'Remover tags'
    WHEN 'move_to_stage' THEN 'Mover para a coluna'
    WHEN 'assign' THEN 'Atribuir'
    WHEN 'unassign' THEN 'Remover responsável'
    WHEN 'follow' THEN 'Seguir a tarefa'
    WHEN 'set_urgent' THEN 'Marcar como urgente'
    WHEN 'clear_urgent' THEN 'Desmarcar urgente'
    WHEN 'set_due_date' THEN 'Definir prazo'
    WHEN 'add_comment' THEN 'Comentar'
    WHEN 'notify_me' THEN 'Avisar a pessoa'
    WHEN 'start_timer' THEN 'Ativar play'
    ELSE 'Pausar play'
  END AS action,
  tag.name AS tag,
  CASE WHEN tag.is_archived THEN 'Sim' WHEN tag.id IS NOT NULL THEN 'Não' END AS is_tag_archived,
  action_stage.name AS action_column,
  action_person.name AS action_person,
  action.day_count AS action_day_count,
  action.comment_body AS action_comment,
  automation.created_at AT TIME ZONE company.time_zone AS created_at,
  automation.updated_at AT TIME ZONE company.time_zone AS updated_at,
  automation.id AS automation_id,
  automation.company_id,
  automation.user_id,
  tag.id AS tag_id
FROM personal_automations AS automation
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = automation.company_id
JOIN users AS person ON person.id = automation.user_id
JOIN personal_automation_actions AS action ON action.automation_id = automation.id
LEFT JOIN personal_automation_action_tags AS action_tag ON action_tag.action_id = action.id
LEFT JOIN tags AS tag ON tag.id = action_tag.tag_id
LEFT JOIN board_stages AS trigger_stage ON trigger_stage.id = automation.trigger_stage_id
LEFT JOIN boards AS board ON board.id = automation.board_id
LEFT JOIN projects AS project ON project.id = automation.project_id
LEFT JOIN task_types AS task_type ON task_type.id = automation.task_type_id
LEFT JOIN board_stages AS condition_stage ON condition_stage.id = automation.stage_id
LEFT JOIN tags AS condition_tag ON condition_tag.id = automation.tag_id
LEFT JOIN board_stages AS action_stage ON action_stage.id = action.stage_id
LEFT JOIN users AS action_person ON action_person.id = action.user_id;
--> statement-breakpoint
-- One row per time an automation ran for a task: what came of it, and why it could not act.
CREATE VIEW "report_personal_automation_runs" AS
SELECT
  company.name AS company,
  person.name AS person,
  automation.name AS automation,
  task.number AS task_number,
  task.title AS task_title,
  board.name AS board,
  CASE run.outcome::text
    WHEN 'applied' THEN 'Agiu'
    WHEN 'unchanged' THEN 'Nada a mudar'
    ELSE 'Não pôde agir'
  END AS outcome,
  CASE run.skip_reason::text
    WHEN 'not_visible' THEN 'A pessoa não vê a tarefa'
    WHEN 'not_allowed' THEN 'Sem permissão'
    WHEN 'column_rules' THEN 'Regras da coluna'
    WHEN 'not_applicable' THEN 'Não se aplica'
    WHEN 'failed' THEN 'Erro'
  END AS skip_reason,
  run.skipped_action_count,
  run.ran_at AT TIME ZONE company.time_zone AS ran_at,
  run.id AS run_id,
  run.automation_id,
  run.task_id,
  run.trigger_event_id,
  run.company_id,
  automation.user_id
FROM personal_automation_runs AS run
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = run.company_id
JOIN personal_automations AS automation ON automation.id = run.automation_id
JOIN users AS person ON person.id = automation.user_id
JOIN tasks AS task ON task.id = run.task_id
JOIN boards AS board ON board.id = task.board_id;
