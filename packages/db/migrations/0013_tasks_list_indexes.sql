-- Two indexes for Empresa › Tarefas (owner, 2026-12-10: the list itself was slow to show;
-- docs/reports/2026-12-10-tasks-list-load.md). Indexes only: no table, row or answer changes.
-- - tasks_company_table_idx: the company's tasks newest first, with every column the list
--   filters, sorts and chooses by and the visibility check's board and id. Its pages walk it and
--   stop after the page; its counts, its other orders and its filter choices read it instead of
--   the tasks table, whose rows carry the descriptions.
-- - tasks_company_title_idx: the first page in title order without sorting every title, with
--   what the visibility check and the open / delivered filter read.
-- On a 61,000-task company each takes about a second to build, while it blocks writes to tasks.
CREATE INDEX "tasks_company_table_idx" ON "tasks" USING btree ("company_id","number","id","board_id","stage_id","project_id","main_task_id","created_by","type_id","is_urgent","estimate_minutes");--> statement-breakpoint
CREATE INDEX "tasks_company_title_idx" ON "tasks" USING btree ("company_id","title","number","id","board_id","stage_id");
