-- Who follows a task (Seguidores), any active person of the company:
-- 1. `task_followers`: one row per task and person following it, with when they started.
-- 2. `report_task_followers`: the same, readable (one row per task and follower), to count who
--    follows what in a spreadsheet.
--
-- Safe to run again, like 0017: each step runs only while information_schema says it has not
-- happened yet (prepared from a string, else `DO 0`).
CREATE TABLE IF NOT EXISTS `task_followers` (
	`task_id` char(26) NOT NULL,
	`user_id` char(26) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `task_followers_task_id_user_id_pk` PRIMARY KEY(`task_id`,`user_id`)
);--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'task_followers' AND CONSTRAINT_NAME = 'task_followers_task_id_tasks_id_fk'), 'ALTER TABLE `task_followers` ADD CONSTRAINT `task_followers_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'task_followers' AND CONSTRAINT_NAME = 'task_followers_user_id_users_id_fk'), 'ALTER TABLE `task_followers` ADD CONSTRAINT `task_followers_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'task_followers' AND INDEX_NAME = 'task_followers_user_id_idx'), 'CREATE INDEX `task_followers_user_id_idx` ON `task_followers` (`user_id`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- report_task_followers: one row per task and person following it.
CREATE OR REPLACE VIEW `report_task_followers` AS
SELECT
  task.number AS task_number,
  task.title AS task_title,
  person.name AS person,
  person.username AS person_username,
  person.email AS person_email,
  board.name AS board,
  stage.name AS stage,
  CASE WHEN stage.time_behaviour = 'done' THEN 'Sim' ELSE 'Não' END AS is_delivered,
  COALESCE(
    (SELECT follower.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= follower.created_at AND zone.ends_at > follower.created_at),
    CONVERT_TZ(follower.created_at, '+00:00', company.time_zone)) AS followed_at,
  company.name AS company_name,
  task.id AS task_id,
  person.id AS user_id,
  board.id AS board_id,
  stage.id AS stage_id,
  company.id AS company_id
FROM task_followers AS follower
JOIN tasks AS task ON task.id = follower.task_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = task.company_id
JOIN users AS person ON person.id = follower.user_id
JOIN boards AS board ON board.id = task.board_id
JOIN board_stages AS stage ON stage.id = task.stage_id;
