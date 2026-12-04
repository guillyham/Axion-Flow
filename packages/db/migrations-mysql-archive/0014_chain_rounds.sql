-- Chain rounds (spec §22, decided 2026-11-28). A main task delivered again after a reopen, once its
-- chain's first follow-up exists, is offered a new round of the same chain: the same steps added
-- again as round 2, 3 … Each item now belongs to a round; existing items are round 1. A type is
-- once per round, and positions count from 0 in each round. The new uniques start with `task_id`
-- and are added before the old ones go, so the foreign key on `task_id` always has an index.
ALTER TABLE `task_followups` ADD `round` int DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_task_round_position_unique` UNIQUE(`task_id`,`round`,`position`);--> statement-breakpoint
ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_task_round_type_unique` UNIQUE(`task_id`,`round`,`type_id`);--> statement-breakpoint
ALTER TABLE `task_followups` DROP INDEX `task_followups_task_position_unique`;--> statement-breakpoint
ALTER TABLE `task_followups` DROP INDEX `task_followups_task_type_unique`;
