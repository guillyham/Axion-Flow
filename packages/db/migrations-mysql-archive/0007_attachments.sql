-- Attachments (spec §21, delivery 1 A4). Files on a task, or sent with one of its comments
-- (`comment_id`). The bytes are on disk under RR_FILES_DIR in a file named `file_key` (a ULID, never
-- the person's file name); copies (comment copied to the main task, cloned task) are new rows
-- with the same `file_key`. Soft-deleted with `deleted_at`; the bytes stay. Nothing exists yet.
CREATE TABLE `attachments` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`task_id` char(26) NOT NULL,
	`comment_id` char(26),
	`file_key` char(26) NOT NULL,
	`file_name` varchar(255) NOT NULL,
	`content_type` varchar(255) NOT NULL,
	`size_bytes` int NOT NULL,
	`uploaded_by` char(26) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`deleted_at` datetime(3),
	CONSTRAINT `attachments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `attachments` ADD CONSTRAINT `attachments_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `attachments` ADD CONSTRAINT `attachments_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `attachments` ADD CONSTRAINT `attachments_comment_id_task_comments_id_fk` FOREIGN KEY (`comment_id`) REFERENCES `task_comments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `attachments` ADD CONSTRAINT `attachments_uploaded_by_users_id_fk` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `attachments_task_id_idx` ON `attachments` (`task_id`,`id`);--> statement-breakpoint
CREATE INDEX `attachments_comment_id_idx` ON `attachments` (`comment_id`);