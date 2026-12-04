CREATE TABLE `task_description_edits` (
	`task_id` char(26) NOT NULL,
	`user_id` char(26) NOT NULL,
	`lease_id` char(36) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	CONSTRAINT `task_description_edits_task_id` PRIMARY KEY(`task_id`)
);
--> statement-breakpoint
ALTER TABLE `task_description_edits` ADD CONSTRAINT `task_description_edits_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_description_edits` ADD CONSTRAINT `task_description_edits_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;