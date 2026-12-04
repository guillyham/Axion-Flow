-- Chain rules per task type, and aborted stages (spec §22, changed 2026-11-28; delivery 1 A8).
-- `board_chain_rules`: one row per step of a board's rule "a new task of type X gets the chain
-- Y then Z". `board_stages.is_aborted` marks a done stage where dropped work goes (Runrun.it's
-- "Abortada"): no follow-up is offered there. Existing boards have no rules and no aborted stage.
CREATE TABLE `board_chain_rules` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`board_id` char(26) NOT NULL,
	`trigger_type_id` char(26) NOT NULL,
	`position` int NOT NULL,
	`type_id` char(26) NOT NULL,
	`max_duration_minutes` int,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `board_chain_rules_id` PRIMARY KEY(`id`),
	CONSTRAINT `board_chain_rules_step_unique` UNIQUE(`board_id`,`trigger_type_id`,`position`),
	CONSTRAINT `board_chain_rules_type_unique` UNIQUE(`board_id`,`trigger_type_id`,`type_id`)
);
--> statement-breakpoint
ALTER TABLE `board_stages` ADD `is_aborted` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `board_chain_rules` ADD CONSTRAINT `board_chain_rules_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `board_chain_rules` ADD CONSTRAINT `board_chain_rules_board_id_boards_id_fk` FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `board_chain_rules` ADD CONSTRAINT `board_chain_rules_trigger_type_id_task_types_id_fk` FOREIGN KEY (`trigger_type_id`) REFERENCES `task_types`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `board_chain_rules` ADD CONSTRAINT `board_chain_rules_type_id_task_types_id_fk` FOREIGN KEY (`type_id`) REFERENCES `task_types`(`id`) ON DELETE no action ON UPDATE no action;