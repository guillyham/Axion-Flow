-- Task comments (spec §21, delivery 1 A3). What people write on a task, soft-deleted with
-- `deleted_at`, edited in place (`edited_at`). `mentions` holds the @-mentioned user ids the
-- client sent, in order. A comment copied to the main task of a chain (§22) is a second row on the
-- main task whose `copy_of_comment_id` points to the original. `body` is MEDIUMTEXT: 20 000
-- characters of 4-byte UTF-8 do not fit in TEXT. Existing tasks have no comments.
CREATE TABLE `task_comments` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`task_id` char(26) NOT NULL,
	`author_id` char(26) NOT NULL,
	`body` mediumtext NOT NULL,
	`mentions` json NOT NULL,
	`copy_of_comment_id` char(26),
	`created_at` datetime(3) NOT NULL,
	`edited_at` datetime(3),
	`deleted_at` datetime(3),
	CONSTRAINT `task_comments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `task_comments` ADD CONSTRAINT `task_comments_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_comments` ADD CONSTRAINT `task_comments_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_comments` ADD CONSTRAINT `task_comments_author_id_users_id_fk` FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_comments` ADD CONSTRAINT `task_comments_copy_of_comment_id_task_comments_id_fk` FOREIGN KEY (`copy_of_comment_id`) REFERENCES `task_comments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `task_comments_task_id_idx` ON `task_comments` (`task_id`,`id`);