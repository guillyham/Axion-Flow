-- The sprint charts find every task that was ever on a board: the task events that put a task on
-- it or took it off (created or imported there, moved in or out, deleted from it). Without an
-- index that read every event of the company: 0.36 s with 80,000 tasks, 2 s with 800,000
-- (docs/reports/2026-12-03-scale-simulation.md, G). This indexes the boards each such event names;
-- the expression and the condition must stay exactly those of boardIdsOfTaskPlacement and
-- isTaskPlacementEvent in packages/db/src/schema/events.ts, or PostgreSQL will not use it.
CREATE INDEX events_task_board_idx ON events USING gin ((ARRAY[payload #>> '{after,boardId}', payload #>> '{before,boardId}', payload ->> 'toBoardId', payload ->> 'fromBoardId', payload ->> 'boardId'])) WHERE entity_type = 'task' AND type IN ('task.created', 'task.imported', 'task.moved', 'task.deleted');
