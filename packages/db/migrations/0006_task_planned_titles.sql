-- The title of the task a board rule "Criar em outro quadro" creates (owner request 2026-12-08):
-- the rule copies the source task's title, but a specification titled "[ESPECIFICAR] Tratar RG…"
-- should make a sprint task without the prefix. So a task may plan, per rule, the title of the
-- task that rule will create from it, as it may choose its board (task_planned_targets) and its
-- project (task_planned_projects). One row per task and rule that has such a title; no row means
-- the source task's own title. View: report_planned_titles.
CREATE TABLE "task_planned_titles" (
	"company_id" char(26) COLLATE "C" NOT NULL,
	"task_id" char(26) COLLATE "C" NOT NULL,
	"automation_id" char(26) COLLATE "C" NOT NULL,
	"title" varchar(500) COLLATE rr_ci NOT NULL,
	"set_by" char(26) COLLATE "C" NOT NULL,
	"set_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_planned_titles_task_id_automation_id_pk" PRIMARY KEY("task_id","automation_id"),
	CONSTRAINT "task_planned_titles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id"),
	CONSTRAINT "task_planned_titles_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade,
	CONSTRAINT "task_planned_titles_automation_id_board_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."board_automations"("id") ON DELETE cascade,
	CONSTRAINT "task_planned_titles_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id")
);
--> statement-breakpoint
CREATE INDEX "task_planned_titles_automation_id_idx" ON "task_planned_titles" USING btree ("automation_id");
--> statement-breakpoint
-- PostgreSQL does not index foreign keys by itself; this keeps deletes of companies fast.
CREATE INDEX "task_planned_titles_company_id_idx" ON "task_planned_titles" USING btree ("company_id");
--> statement-breakpoint
-- One row per task that planned the title of the task its board rule creates: the rule, the
-- source task's own title (what the rule would use by itself), and the title planned on the task,
-- by whom and when.
CREATE VIEW "report_planned_titles" AS
SELECT
  company.name AS company,
  board.name AS board,
  task.number AS task_number,
  task.title AS task_title,
  automation.name AS automation,
  planned.title AS planned_title,
  setter.name AS set_by,
  planned.set_at AT TIME ZONE company.time_zone AS set_at,
  planned.task_id,
  planned.automation_id,
  planned.company_id
FROM task_planned_titles AS planned
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = planned.company_id
JOIN tasks AS task ON task.id = planned.task_id
JOIN boards AS board ON board.id = task.board_id
JOIN board_automations AS automation ON automation.id = planned.automation_id
JOIN users AS setter ON setter.id = planned.set_by;
