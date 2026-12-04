-- Planejamento's board (owner request 2026-12-03): a board rule "Criar em outro quadro" picks
-- where it creates, and a task may choose another board for itself when needed. One row per task
-- and rule that has such a choice; no row means the rule's own target. View: report_planned_targets.
CREATE TABLE "task_planned_targets" (
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"automation_id" char(26) COLLATE rr_ci NOT NULL,
	"target_board_id" char(26) COLLATE rr_ci NOT NULL,
	"set_by" char(26) COLLATE rr_ci NOT NULL,
	"set_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_planned_targets_task_id_automation_id_pk" PRIMARY KEY("task_id","automation_id")
);
--> statement-breakpoint
ALTER TABLE "task_planned_targets" ADD CONSTRAINT "task_planned_targets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_targets" ADD CONSTRAINT "task_planned_targets_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_targets" ADD CONSTRAINT "task_planned_targets_automation_id_board_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."board_automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_targets" ADD CONSTRAINT "task_planned_targets_target_board_id_boards_id_fk" FOREIGN KEY ("target_board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_planned_targets" ADD CONSTRAINT "task_planned_targets_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_planned_targets_automation_id_idx" ON "task_planned_targets" USING btree ("automation_id");--> statement-breakpoint
CREATE INDEX "task_planned_targets_target_board_id_idx" ON "task_planned_targets" USING btree ("target_board_id");;
--> statement-breakpoint
-- PostgreSQL does not index foreign keys by itself; this keeps deletes of companies fast.
CREATE INDEX "task_planned_targets_company_id_idx" ON "task_planned_targets" USING btree ("company_id");
--> statement-breakpoint
-- One row per task whose board rule creates somewhere other than the rule's own target: the rule,
-- what it would pick by itself, and the board chosen on the task, by whom and when.
CREATE VIEW "report_planned_targets" AS
SELECT
  company.name AS company,
  board.name AS board,
  task.number AS task_number,
  task.title AS task_title,
  automation.name AS automation,
  CASE automation.target_mode
    WHEN 'current_sprint' THEN 'Sprint atual de ' || automation.target_name_stem
    ELSE rule_board.name
  END AS rule_target,
  chosen_board.name AS chosen_board,
  setter.name AS set_by,
  chosen.set_at AT TIME ZONE company.time_zone AS set_at,
  chosen.task_id,
  chosen.automation_id,
  chosen.target_board_id,
  chosen.company_id
FROM task_planned_targets AS chosen
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = chosen.company_id
JOIN tasks AS task ON task.id = chosen.task_id
JOIN boards AS board ON board.id = task.board_id
JOIN board_automations AS automation ON automation.id = chosen.automation_id
JOIN boards AS chosen_board ON chosen_board.id = chosen.target_board_id
JOIN users AS setter ON setter.id = chosen.set_by
LEFT JOIN boards AS rule_board ON rule_board.id = automation.target_board_id;
