-- Meu perfil (user request 2026-11-29, modelled on Runrun.it's "Meu perfil" page): what each person
-- fills in about themself, all optional, on `users`:
-- `job_title` (Cargo), `phone_number` (Telefone), `birth_date` (Data de nascimento),
-- `works_here_since` (Na empresa desde: a month, stored as its first day), `time_zone` (Fuso
-- horário; NULL means the company's), `avatar_file_key` and `avatar_content_type` (Foto: the image
-- in RR_FILES_DIR, like `attachments.file_key`). The language already had `users.locale`.
--
-- `report_people` gains `job_title`, `time_zone` (the person's, else the company's),
-- `works_here_since`, `birthday` (day and month only, "25/03") and `has_photo`. Phone numbers and
-- birth dates are personal: no report view shows the phone or the birth year
-- (docs/database.md, "Dados pessoais"). The rest of the view is its 0024 definition.
--
-- Safe to run again, like 0030 to 0033: each column is added only while information_schema says
-- it is not there yet, and the view is CREATE OR REPLACE.
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'job_title'), 'ALTER TABLE `users` ADD `job_title` varchar(100)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'phone_number'), 'ALTER TABLE `users` ADD `phone_number` varchar(40)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'birth_date'), 'ALTER TABLE `users` ADD `birth_date` date', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'works_here_since'), 'ALTER TABLE `users` ADD `works_here_since` date', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'time_zone'), 'ALTER TABLE `users` ADD `time_zone` varchar(64)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'avatar_file_key'), 'ALTER TABLE `users` ADD `avatar_file_key` char(26)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'avatar_content_type'), 'ALTER TABLE `users` ADD `avatar_content_type` varchar(32)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- report_people: one row per person, with the profile fields people would count or list.
CREATE OR REPLACE VIEW `report_people` AS
SELECT
  person.name AS name,
  person.username AS username,
  person.email AS email,
  person.job_title AS job_title,
  CASE person.role
    WHEN 'admin' THEN 'Administrador'
    WHEN 'manager' THEN 'Gestor'
    WHEN 'member' THEN 'Membro'
    WHEN 'guest' THEN 'Convidado'
  END AS role,
  profile.name AS profile,
  CASE WHEN person.is_active THEN 'Sim' ELSE 'Não' END AS is_active,
  CASE
    WHEN NOT person.is_active AND EXISTS (
      SELECT 1 FROM events AS event
       WHERE event.entity_type = 'user' AND event.entity_id = person.id
         AND event.type = 'user.imported' AND event.payload->>'$.isFormer' = 'true')
    THEN 'Sim' ELSE 'Não'
  END AS is_former_user,
  (SELECT GROUP_CONCAT(team.name ORDER BY team.name SEPARATOR ', ')
     FROM team_members AS membership JOIN teams AS team ON team.id = membership.team_id
     WHERE membership.user_id = person.id) AS teams,
  (SELECT COUNT(*) FROM task_assignees AS assignee
     JOIN tasks AS task ON task.id = assignee.task_id
     JOIN board_stages AS stage ON stage.id = task.stage_id
     WHERE assignee.user_id = person.id AND stage.time_behaviour <> 'done') AS open_task_count,
  -- All of the person's time, on every task; a timer still running counts up to now.
  (SELECT CAST(COALESCE(SUM(CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL
         THEN TIMESTAMPDIFF(SECOND, entry.started_at, UTC_TIMESTAMP(3))
         ELSE entry.duration_seconds END), 0) / 3600 AS DECIMAL(10, 2))
     FROM time_entries AS entry WHERE entry.user_id = person.id) AS worked_hours,
  person.locale AS language,
  COALESCE(person.time_zone, company.time_zone) AS time_zone,
  person.works_here_since AS works_here_since,
  -- Day and month only: the year is personal (docs/database.md, "Dados pessoais").
  DATE_FORMAT(person.birth_date, '%d/%m') AS birthday,
  CASE WHEN person.avatar_file_key IS NOT NULL THEN 'Sim' ELSE 'Não' END AS has_photo,
  COALESCE(
    (SELECT person.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= person.created_at AND zone.ends_at > person.created_at),
    CONVERT_TZ(person.created_at, '+00:00', company.time_zone)) AS created_at,
  company.name AS company_name,
  person.id AS user_id,
  company.id AS company_id
FROM users AS person
JOIN permission_profiles AS profile ON profile.id = person.profile_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = person.company_id;
