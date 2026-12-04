-- Delivery 1 task fields. Tasks get a plain-text description, the task they were created from
-- ("Criar a partir desta") and `deleted_at` for the soft delete: a deleted task is invisible
-- everywhere and its number is never given out again. Existing tasks start with no
-- description, no origin and not deleted.
--
-- `task_assignees` holds the people a task is assigned to, in order; existing tasks have none.
-- Task types get an optional short name (follow-up titles) and colour; existing ones have neither.
CREATE TABLE `task_assignees` (
	`task_id` char(26) NOT NULL,
	`user_id` char(26) NOT NULL,
	`position` int NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `task_assignees_task_id_user_id_pk` PRIMARY KEY(`task_id`,`user_id`)
);
--> statement-breakpoint
ALTER TABLE `task_types` ADD `short_name` varchar(32);--> statement-breakpoint
ALTER TABLE `task_types` ADD `color` varchar(32);--> statement-breakpoint
ALTER TABLE `tasks` ADD `description` mediumtext;--> statement-breakpoint
ALTER TABLE `tasks` ADD `created_from_task_id` char(26);--> statement-breakpoint
ALTER TABLE `tasks` ADD `deleted_at` datetime(3);--> statement-breakpoint
ALTER TABLE `task_assignees` ADD CONSTRAINT `task_assignees_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_assignees` ADD CONSTRAINT `task_assignees_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_created_from_task_id_tasks_id_fk` FOREIGN KEY (`created_from_task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;