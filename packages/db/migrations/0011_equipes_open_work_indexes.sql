-- Two indexes for Equipes (owner request 2026-12-09: after the import of 61,000 tasks its
-- Capacidade and its tasks each took over 2 s, the slowest requests the app sent;
-- docs/reports/2026-12-09-teams-load.md). Indexes only: no table, row or answer changes.
-- - tasks_stage_work_idx: the open tasks of the people listed, found by their stages and read
--   from the index alone. Open tasks are a few among years of delivered ones, but spread over the
--   whole table, so reading their rows read most of it. It holds what the counts, the late and
--   urgent marks, the estimates and the visibility check need.
-- - events_task_moves_idx: when each task last moved between stages (what someone is working on
--   now, what they delivered this week), from the moves alone instead of each task's history.
CREATE INDEX "events_task_moves_idx" ON "events" USING btree ("entity_id","occurred_at") WHERE type = 'task.moved';--> statement-breakpoint
CREATE INDEX "tasks_stage_work_idx" ON "tasks" USING btree ("stage_id","id","company_id","board_id","number","is_urgent","desired_due_at","estimate_minutes");
