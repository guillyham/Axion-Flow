-- Parent-first atomic table definitions also allow a safe replay after interrupted bookkeeping.
CREATE TABLE IF NOT EXISTS `personal_automations` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`user_id` char(26) NOT NULL,
	`name` varchar(120) NOT NULL,
	`description` varchar(1000) NOT NULL,
	`is_enabled` boolean NOT NULL DEFAULT true,
	`trigger` enum('timer_started','timer_paused','task_delivered','task_aborted') NOT NULL,
	`board_id` char(26),
	`project_id` char(26),
	`task_type_id` char(26),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `personal_automations_id` PRIMARY KEY(`id`),
	CONSTRAINT `personal_automations_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `personal_automations_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `personal_automations_board_id_boards_id_fk` FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `personal_automations_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action,
	CONSTRAINT `personal_automations_task_type_id_task_types_id_fk` FOREIGN KEY (`task_type_id`) REFERENCES `task_types`(`id`) ON DELETE no action ON UPDATE no action,
	INDEX `personal_automations_owner_trigger_idx` (`company_id`,`user_id`,`is_enabled`,`trigger`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `personal_automation_actions` (
	`id` char(26) NOT NULL,
	`automation_id` char(26) NOT NULL,
	`position` int NOT NULL,
	`kind` enum('add_tags','remove_tags') NOT NULL,
	CONSTRAINT `personal_automation_actions_id` PRIMARY KEY(`id`),
	CONSTRAINT `personal_automation_actions_position_unique` UNIQUE(`automation_id`,`position`),
	CONSTRAINT `personal_actions_automation_fk` FOREIGN KEY (`automation_id`) REFERENCES `personal_automations`(`id`) ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `personal_automation_action_tags` (
	`action_id` char(26) NOT NULL,
	`tag_id` char(26) NOT NULL,
	CONSTRAINT `personal_automation_action_tags_action_id_tag_id_pk` PRIMARY KEY(`action_id`,`tag_id`),
	CONSTRAINT `personal_action_tags_action_fk` FOREIGN KEY (`action_id`) REFERENCES `personal_automation_actions`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `personal_automation_action_tags_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE OR REPLACE VIEW report_personal_automations AS
SELECT company.name AS company, person.name AS person, automation.name AS automation,
       automation.description,
       CASE WHEN automation.is_enabled THEN 'Sim' ELSE 'Não' END AS is_enabled,
       CASE automation.trigger WHEN 'timer_started' THEN 'Ativar play' WHEN 'timer_paused' THEN 'Pausar play'
         WHEN 'task_delivered' THEN 'Entregar tarefa' ELSE 'Abortar tarefa' END AS trigger_event,
       board.name AS board_condition, project.name AS project_condition, task_type.name AS task_type_condition,
       action.position + 1 AS action_order,
       CASE action.kind WHEN 'add_tags' THEN 'Adicionar tags' ELSE 'Remover tags' END AS action,
       tag.name AS tag, CASE WHEN tag.is_archived THEN 'Sim' ELSE 'Não' END AS is_tag_archived,
       COALESCE((SELECT automation.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
                 WHERE zone.time_zone = company.time_zone AND zone.starts_at <= automation.created_at AND zone.ends_at > automation.created_at),
                CONVERT_TZ(automation.created_at, '+00:00', company.time_zone)) AS created_at,
       COALESCE((SELECT automation.updated_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
                 WHERE zone.time_zone = company.time_zone AND zone.starts_at <= automation.updated_at AND zone.ends_at > automation.updated_at),
                CONVERT_TZ(automation.updated_at, '+00:00', company.time_zone)) AS updated_at,
       automation.id AS automation_id, automation.company_id, automation.user_id, tag.id AS tag_id
FROM personal_automations AS automation
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies) AS company ON company.id = automation.company_id
JOIN users AS person ON person.id = automation.user_id
JOIN personal_automation_actions AS action ON action.automation_id = automation.id
JOIN personal_automation_action_tags AS action_tag ON action_tag.action_id = action.id
JOIN tags AS tag ON tag.id = action_tag.tag_id
LEFT JOIN boards AS board ON board.id = automation.board_id
LEFT JOIN projects AS project ON project.id = automation.project_id
LEFT JOIN task_types AS task_type ON task_type.id = automation.task_type_id;
