-- Indexes that let a board open without reading all of its tasks (measured at 60000 tasks).
-- The first page of a column is ordered by position, then id. The id breaks ties in its own
-- case-insensitive collation (rr_ci), which tasks_stage_position_unique cannot supply, so the
-- whole column was read and sorted. This index gives that exact order, so a page reads a page.
CREATE INDEX tasks_stage_order_idx ON tasks (stage_id, position, id);
--> statement-breakpoint
-- A board's count per column checks visibility, which names the company and the task id (tasks
-- the actor follows). With both in the index the count is read from the index alone.
DROP INDEX tasks_board_stage_idx;
--> statement-breakpoint
CREATE INDEX tasks_board_stage_idx ON tasks (board_id, stage_id, company_id, id);
