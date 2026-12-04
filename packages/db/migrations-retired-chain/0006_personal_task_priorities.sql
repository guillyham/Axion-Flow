-- Each person's own order of their tasks (Eu › Tarefas para mim › Por prioridade), the copy of
-- Runrun.it's per-person priority list. One row per person and task they placed; position 1 is
-- the most important. The order is replaced whole on every save (command users.set_task_priorities,
-- event user.task_priorities_set). A preference, not something people count: no report_* view,
-- and the spreadsheet user does not read it (docs/database.md, "Tabelas sem visão").
CREATE TABLE "personal_task_priorities" (
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"position" integer NOT NULL,
	"saved_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "personal_task_priorities_user_id_task_id_pk" PRIMARY KEY("user_id","task_id"),
	CONSTRAINT "personal_task_priorities_position_unique" UNIQUE("user_id","position"),
	CONSTRAINT "personal_task_priorities_position_positive" CHECK ("position" > 0)
);
--> statement-breakpoint
ALTER TABLE "personal_task_priorities" ADD CONSTRAINT "personal_task_priorities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "personal_task_priorities" ADD CONSTRAINT "personal_task_priorities_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- PostgreSQL does not index foreign keys by itself; this keeps deleting a task fast.
CREATE INDEX "personal_task_priorities_task_id_idx" ON "personal_task_priorities" USING btree ("task_id");
