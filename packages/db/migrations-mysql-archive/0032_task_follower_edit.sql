-- A follower allowed to edit the task (Seguidores › "pode editar"):
-- 1. `task_followers.can_edit`: whether the task's owner let this follower edit it as if they were
--    on its board (they still cannot open the board). Off for everyone who followed before.
-- 2. `report_task_followers` gains `can_edit` ("Sim"/"Não"); the rest as in 0030_task_followers.
--
-- Safe to run again, like 0017: the column is added only while information_schema says it is not
-- there yet (prepared from a string, else `DO 0`).
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'task_followers' AND COLUMN_NAME = 'can_edit'), 'ALTER TABLE `task_followers` ADD `can_edit` boolean DEFAULT false NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- report_task_followers: one row per task and person following it, now saying who may edit.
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
  CASE WHEN follower.can_edit THEN 'Sim' ELSE 'Não' END AS can_edit,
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
