-- An index for the Gráficos do sprint (owner request 2026-12-10: Capacidade and the sprint charts
-- of big sprints took long to show; docs/reports/2026-12-10-sprint-screens-load.md). Index only:
-- no table, row or answer changes.
-- - events_task_chart_idx: each task's history as the charts read it (placed on a board, moved,
--   taken off, its estimate or title changed), in order. Without it the charts read every event
--   of the board's tasks and threw most away: description autosaves, each carrying the whole
--   description twice, were half of a sprint's history and most of what was read.
CREATE INDEX "events_task_chart_idx" ON "events" USING btree ("entity_id","seq") WHERE entity_type = 'task' AND (type IN ('task.created', 'task.imported', 'task.moved', 'task.deleted') OR (type = 'task.updated' AND (payload -> 'after') ?| ARRAY['estimateMinutes', 'title']));
