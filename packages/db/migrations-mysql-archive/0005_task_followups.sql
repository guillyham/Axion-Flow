-- Chained follow-ups (spec §22). `task_followups` is a main task's ordered list of follow-ups
-- (one per chainable type, with an optional maximum duration); `created_task_id` is filled when
-- the follow-up task is created on request after the step before it is delivered. Follow-up
-- tasks point to their main task with `tasks.main_task_id`. Task types get `is_chainable`.
-- Existing tasks have no chain and no main task; existing types do not chain.
CREATE TABLE `task_followups` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`task_id` char(26) NOT NULL,
	`position` int NOT NULL,
	`type_id` char(26) NOT NULL,
	`max_duration_minutes` int,
	`created_task_id` char(26),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `task_followups_id` PRIMARY KEY(`id`),
	CONSTRAINT `task_followups_task_position_unique` UNIQUE(`task_id`,`position`),
	CONSTRAINT `task_followups_task_type_unique` UNIQUE(`task_id`,`type_id`),
	CONSTRAINT `task_followups_created_task_unique` UNIQUE(`created_task_id`)
);
--> statement-breakpoint
ALTER TABLE `task_types` ADD `is_chainable` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `main_task_id` char(26);--> statement-breakpoint
ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_type_id_task_types_id_fk` FOREIGN KEY (`type_id`) REFERENCES `task_types`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_created_task_id_tasks_id_fk` FOREIGN KEY (`created_task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_main_task_id_tasks_id_fk` FOREIGN KEY (`main_task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;