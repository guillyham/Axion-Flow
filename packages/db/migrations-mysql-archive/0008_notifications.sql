-- In-app notifications (spec §26, delivery 1 A6): one row per recipient, written by the worker
-- from events. `(event_id, user_id, kind)` is unique so an event dispatched twice never notifies
-- twice. Also an index on `events (entity_id, seq)` for the task log (Registro, §21), which reads
-- one entity's history in order; it changes no `events` row.
CREATE TABLE `notifications` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`user_id` char(26) NOT NULL,
	`kind` enum('assigned','comment','mention','followup_pending') NOT NULL,
	`task_id` char(26) NOT NULL,
	`actor_id` char(26),
	`event_id` char(26) NOT NULL,
	`data` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`read_at` datetime(3),
	CONSTRAINT `notifications_id` PRIMARY KEY(`id`),
	CONSTRAINT `notifications_event_user_kind_unique` UNIQUE(`event_id`,`user_id`,`kind`)
);
--> statement-breakpoint
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `notifications_user_id_idx` ON `notifications` (`user_id`,`id`);--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `events_entity_seq_idx` ON `events` (`entity_id`,`seq`);