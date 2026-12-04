-- Stages get a time behaviour and a "fixed" flag (the Backlog every board is created with).
-- Stages that already exist become `not_counting` and not fixed. Boards could not be created
-- through the application before this migration, so no board is left without its Backlog.
--
-- `task_counters` holds the last task number given out per company; it starts from the tasks
-- that already exist.
CREATE TABLE `task_counters` (
	`company_id` char(26) NOT NULL,
	`last_number` int NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `task_counters_company_id` PRIMARY KEY(`company_id`)
);
--> statement-breakpoint
ALTER TABLE `board_stages` ADD `time_behaviour` enum('not_counting','counting','paused','done') DEFAULT 'not_counting' NOT NULL;--> statement-breakpoint
ALTER TABLE `board_stages` ADD `is_fixed` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `task_counters` ADD CONSTRAINT `task_counters_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO `task_counters` (`company_id`, `last_number`, `created_at`, `updated_at`)
SELECT `company_id`, MAX(`number`), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3) FROM `tasks` GROUP BY `company_id`;
