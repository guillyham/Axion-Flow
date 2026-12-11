-- Tarefas recentes (owner request 2026-12-11): the last tasks each person opened, newest first, at
-- most 30 per person (the API trims the oldest). Bookkeeping about one person, written without a
-- command or an event, like the error registry: an `events` row per opening would fill the
-- permanent history with nothing about the task. Private to the person: no report_* view and no
-- grant to the report reader. A new, empty table: its foreign keys check no rows, so the brief
-- lock they take on `tasks` and `users` lasts milliseconds whatever their size.
CREATE TABLE "recent_tasks" (
	"user_id" char(26) COLLATE "C" NOT NULL,
	"task_id" char(26) COLLATE "C" NOT NULL,
	"opened_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "recent_tasks_user_id_task_id_pk" PRIMARY KEY("user_id","task_id")
);
--> statement-breakpoint
ALTER TABLE "recent_tasks" ADD CONSTRAINT "recent_tasks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recent_tasks" ADD CONSTRAINT "recent_tasks_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recent_tasks_user_id_opened_at_idx" ON "recent_tasks" USING btree ("user_id","opened_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "recent_tasks_task_id_idx" ON "recent_tasks" USING btree ("task_id");