-- Tags (spec §20): company-wide labels set by hand on tasks, and the link that puts them on tasks.
-- A tag is archived (`is_archived`), never deleted, so the tasks that carry it keep it. Tag names are
-- unique per company under the table collation (accent- and case-insensitive).
CREATE TABLE `tags` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`name` varchar(255) NOT NULL,
	`color` varchar(32),
	`is_archived` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `tags_id` PRIMARY KEY(`id`),
	CONSTRAINT `tags_company_name_unique` UNIQUE(`company_id`,`name`)
);
--> statement-breakpoint
CREATE TABLE `task_tags` (
	`task_id` char(26) NOT NULL,
	`tag_id` char(26) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `task_tags_task_id_tag_id_pk` PRIMARY KEY(`task_id`,`tag_id`)
);
--> statement-breakpoint
ALTER TABLE `tags` ADD CONSTRAINT `tags_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_tags` ADD CONSTRAINT `task_tags_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_tags` ADD CONSTRAINT `task_tags_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `task_tags_tag_id_idx` ON `task_tags` (`tag_id`);