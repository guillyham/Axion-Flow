-- Planejamento's project (owner request 2026-12-06): a board rule "Criar em outro quadro" puts the
-- task it creates in the source task's project, and a task may choose another project for it, as
-- it may choose another board (task_planned_targets). One row per task and rule that has such a
-- choice; no row means the source task's own project. A new table rather than a column on
-- task_planned_targets: the two choices are made apart, and a row there means "another board".
-- View: report_planned_projects.
CREATE TABLE "task_planned_projects" (
	"company_id" char(26) COLLATE "C" NOT NULL,
	"task_id" char(26) COLLATE "C" NOT NULL,
	"automation_id" char(26) COLLATE "C" NOT NULL,
	"project_id" char(26) COLLATE "C" NOT NULL,
	"set_by" char(26) COLLATE "C" NOT NULL,
	"set_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_planned_projects_task_id_automation_id_pk" PRIMARY KEY("task_id","automation_id"),
	CONSTRAINT "task_planned_projects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id"),
	CONSTRAINT "task_planned_projects_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade,
	CONSTRAINT "task_planned_projects_automation_id_board_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."board_automations"("id") ON DELETE cascade,
	CONSTRAINT "task_planned_projects_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade,
	CONSTRAINT "task_planned_projects_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id")
);
--> statement-breakpoint
CREATE INDEX "task_planned_projects_automation_id_idx" ON "task_planned_projects" USING btree ("automation_id");
--> statement-breakpoint
CREATE INDEX "task_planned_projects_project_id_idx" ON "task_planned_projects" USING btree ("project_id");
--> statement-breakpoint
-- PostgreSQL does not index foreign keys by itself; this keeps deletes of companies fast.
CREATE INDEX "task_planned_projects_company_id_idx" ON "task_planned_projects" USING btree ("company_id");
--> statement-breakpoint
-- One row per task that chose the project of the task its board rule creates: the rule, the
-- source task's own project (what the rule would use by itself), and the project chosen on the
-- task, by whom and when.
CREATE VIEW "report_planned_projects" AS
SELECT
  company.name AS company,
  board.name AS board,
  task.number AS task_number,
  task.title AS task_title,
  automation.name AS automation,
  own_project.name AS source_project,
  chosen_project.name AS chosen_project,
  setter.name AS set_by,
  chosen.set_at AT TIME ZONE company.time_zone AS set_at,
  chosen.task_id,
  chosen.automation_id,
  chosen.project_id,
  chosen.company_id
FROM task_planned_projects AS chosen
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = chosen.company_id
JOIN tasks AS task ON task.id = chosen.task_id
JOIN boards AS board ON board.id = task.board_id
JOIN board_automations AS automation ON automation.id = chosen.automation_id
JOIN projects AS chosen_project ON chosen_project.id = chosen.project_id
JOIN users AS setter ON setter.id = chosen.set_by
LEFT JOIN projects AS own_project ON own_project.id = task.project_id;
