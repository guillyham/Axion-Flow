-- Eu › Tarefas para mim, faster (owner's report 2026-12-09: most of a second to show 5 open tasks).
-- After the Runrun.it import a person has thousands of delivered tasks, and Eu asks for the few
-- that are open: its list and its sub-tab counts found the person's tasks through indexes that
-- hold only the person, then read every one of those tasks from the table (wide rows, with their
-- descriptions) to look at its stage and throw the delivered ones away. The cost grew with the
-- person's history instead of with what the screen shows.
--
-- These indexes hold the stage next to what Eu starts from, so the open tasks are told apart in
-- the index and only they are read from the table (apps/api/src/routes/task-queries.ts,
-- `inStagesOfKindAmong`; routes/eu-lists.explain.regression.test.ts):
-- - a person's assignments and follows with their task ids (Tarefas para mim, Que sigo, and the
--   follows every member's visibility check reads);
-- - each task's stage, by id;
-- - each creator's tasks with their stage (Que criei).
-- New indexes only: no table, column, view or data changes. On a 61,000-task company each takes
-- well under a second to build, while it blocks writes to its table.
CREATE INDEX "task_assignees_user_task_idx" ON "task_assignees" USING btree ("user_id","task_id");--> statement-breakpoint
CREATE INDEX "task_followers_user_task_idx" ON "task_followers" USING btree ("user_id","task_id");--> statement-breakpoint
CREATE INDEX "tasks_id_stage_idx" ON "tasks" USING btree ("id","stage_id");--> statement-breakpoint
CREATE INDEX "tasks_created_by_stage_idx" ON "tasks" USING btree ("created_by","stage_id","id");
