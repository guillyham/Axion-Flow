-- Compartilhar (owner request 2026-12-09): someone who sees a task shares it, with an optional
-- note, with other people of the company; the task lands in their tabs and glows there until they
-- open it. One row per person per share; `opened_at` null = not opened yet. The row grants
-- nothing: someone who could not see the task was made its follower by the same command.
-- `notifications.kind` gains `shared`, the receiver's bell entry. Nothing writes the new value in
-- this migration, so adding it inside the migrator's transaction is allowed. View:
-- report_task_shares.
ALTER TYPE "public"."notifications_kind" ADD VALUE 'shared';--> statement-breakpoint
CREATE TABLE "task_shares" (
	"id" char(26) COLLATE "C" PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE "C" NOT NULL,
	"task_id" char(26) COLLATE "C" NOT NULL,
	"shared_with_user_id" char(26) COLLATE "C" NOT NULL,
	"shared_by_user_id" char(26) COLLATE "C",
	"note" varchar(500) COLLATE rr_ci,
	"shared_at" timestamp (3) with time zone NOT NULL,
	"opened_at" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "task_shares" ADD CONSTRAINT "task_shares_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_shares" ADD CONSTRAINT "task_shares_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_shares" ADD CONSTRAINT "task_shares_shared_with_user_id_users_id_fk" FOREIGN KEY ("shared_with_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_shares" ADD CONSTRAINT "task_shares_shared_by_user_id_users_id_fk" FOREIGN KEY ("shared_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- The receiver's unopened shares, read on every /auth/me.
CREATE INDEX "task_shares_shared_with_user_id_task_id_idx" ON "task_shares" USING btree ("shared_with_user_id","task_id");--> statement-breakpoint
-- Deleting a task removes its shares.
CREATE INDEX "task_shares_task_id_idx" ON "task_shares" USING btree ("task_id");--> statement-breakpoint
-- PostgreSQL does not index foreign keys by itself; this keeps deletes of companies fast.
CREATE INDEX "task_shares_company_id_idx" ON "task_shares" USING btree ("company_id");--> statement-breakpoint
-- One row per person a task was shared with: the task, who got it, who sent it, the note, when,
-- and whether (and when) they opened its tab.
CREATE VIEW "report_task_shares" AS
SELECT
  task.number AS task_number,
  task.title AS task_title,
  board.name AS board,
  receiver.name AS shared_with,
  sender.name AS shared_by,
  share.note,
  share.shared_at AT TIME ZONE company.time_zone AS shared_at,
  CASE WHEN share.opened_at IS NULL THEN 'Não' ELSE 'Sim' END AS is_opened,
  share.opened_at AT TIME ZONE company.time_zone AS opened_at,
  company.name AS company_name,
  share.task_id,
  share.shared_with_user_id,
  share.shared_by_user_id,
  share.id AS share_id,
  share.company_id
FROM task_shares AS share
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = share.company_id
JOIN tasks AS task ON task.id = share.task_id
JOIN boards AS board ON board.id = task.board_id
JOIN users AS receiver ON receiver.id = share.shared_with_user_id
LEFT JOIN users AS sender ON sender.id = share.shared_by_user_id;
