-- Project visibility (user request 2026-11-29: "no group selection or restrictions?"): a project
-- that is not "Visível para todos" (`projects.is_visible_to_everyone` false, Runrun.it's "Apenas
-- usuários selecionados") is seen only by the people and teams chosen for it, and by those who
-- manage projects. The rule is in packages/db/src/visibility.ts; this migration only stores who.
-- 1. `project_viewers`: one row per project and person chosen to see it.
-- 2. `project_viewer_teams`: one row per project and team chosen to see it.
-- 3. `report_projects` gains `chosen_people` and `chosen_teams` (names, comma-separated); the rest
--    as 0034 wrote it. `report_project_viewers` is new: one row per project and person or team
--    chosen, to join or count.
-- No existing table is altered, so no other view needs creating again.
--
-- Safe to run again, like 0029: the tables are CREATE IF NOT EXISTS, each key and index is added
-- only while information_schema says it is not there yet (prepared from a string, else `DO 0`),
-- and the views are CREATE OR REPLACE.
-- 1. and 2. The tables.
CREATE TABLE IF NOT EXISTS `project_viewers` (
	`project_id` char(26) NOT NULL,
	`user_id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `project_viewers_project_id_user_id_pk` PRIMARY KEY(`project_id`,`user_id`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `project_viewer_teams` (
	`project_id` char(26) NOT NULL,
	`team_id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `project_viewer_teams_project_id_team_id_pk` PRIMARY KEY(`project_id`,`team_id`)
);--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'project_viewers' AND CONSTRAINT_NAME = 'project_viewers_project_id_projects_id_fk'), 'ALTER TABLE `project_viewers` ADD CONSTRAINT `project_viewers_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'project_viewers' AND CONSTRAINT_NAME = 'project_viewers_user_id_users_id_fk'), 'ALTER TABLE `project_viewers` ADD CONSTRAINT `project_viewers_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'project_viewers' AND CONSTRAINT_NAME = 'project_viewers_company_id_companies_id_fk'), 'ALTER TABLE `project_viewers` ADD CONSTRAINT `project_viewers_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'project_viewer_teams' AND CONSTRAINT_NAME = 'project_viewer_teams_project_id_projects_id_fk'), 'ALTER TABLE `project_viewer_teams` ADD CONSTRAINT `project_viewer_teams_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'project_viewer_teams' AND CONSTRAINT_NAME = 'project_viewer_teams_team_id_teams_id_fk'), 'ALTER TABLE `project_viewer_teams` ADD CONSTRAINT `project_viewer_teams_team_id_teams_id_fk` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'project_viewer_teams' AND CONSTRAINT_NAME = 'project_viewer_teams_company_id_companies_id_fk'), 'ALTER TABLE `project_viewer_teams` ADD CONSTRAINT `project_viewer_teams_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'project_viewers' AND INDEX_NAME = 'project_viewers_user_id_idx'), 'CREATE INDEX `project_viewers_user_id_idx` ON `project_viewers` (`user_id`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'project_viewer_teams' AND INDEX_NAME = 'project_viewer_teams_team_id_idx'), 'CREATE INDEX `project_viewer_teams_team_id_idx` ON `project_viewer_teams` (`team_id`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- 3. The views. Times in the company's time zone, as every report view (0015).
CREATE OR REPLACE VIEW `report_projects` AS
SELECT
  project.name AS project,
  client.name AS client,
  CASE WHEN project.is_closed THEN 'Sim' ELSE 'Não' END AS is_closed,
  CASE WHEN client.is_active THEN 'Sim' ELSE 'Não' END AS is_client_active,
  CASE WHEN project.is_visible_to_everyone THEN 'Visível para todos'
       ELSE 'Apenas pessoas selecionadas' END AS visibility,
  -- The people and teams chosen to see a project that is not visible to everyone, by name. Kept
  -- while it is visible to everyone, too: they count again if it is restricted once more.
  (SELECT GROUP_CONCAT(person.name ORDER BY person.name SEPARATOR ', ')
     FROM project_viewers AS viewer JOIN users AS person ON person.id = viewer.user_id
     WHERE viewer.project_id = project.id) AS chosen_people,
  (SELECT GROUP_CONCAT(team.name ORDER BY team.name SEPARATOR ', ')
     FROM project_viewer_teams AS viewer JOIN teams AS team ON team.id = viewer.team_id
     WHERE viewer.project_id = project.id) AS chosen_teams,
  project.starts_on AS starts_on,
  project.desired_due_on AS desired_due_on,
  COALESCE(
    (SELECT project.closed_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= project.closed_at AND zone.ends_at > project.closed_at),
    CONVERT_TZ(project.closed_at, '+00:00', company.time_zone)) AS closed_at,
  -- Days past the desired delivery of an open project, in the company's calendar; empty when not late.
  CASE WHEN NOT project.is_closed AND project.desired_due_on < company_today.day
    THEN DATEDIFF(company_today.day, project.desired_due_on)
  END AS days_late,
  totals.task_count AS task_count,
  totals.task_count - totals.delivered_task_count AS open_task_count,
  totals.not_assigned_task_count AS not_assigned_task_count,
  totals.queued_task_count AS queued_task_count,
  totals.working_task_count AS working_task_count,
  totals.delivered_task_count AS delivered_task_count,
  -- Delivered tasks out of all of them, in percent; empty when there are no tasks.
  CAST(totals.delivered_task_count * 100 / NULLIF(totals.task_count, 0) AS DECIMAL(6, 1)) AS delivered_task_percent,
  -- The tasks' own estimates added up (tasks without one add nothing).
  CAST(totals.estimate_minutes / 60 AS DECIMAL(10, 2)) AS estimate_hours,
  -- Everyone's time on the tasks; a timer still running counts up to now.
  CAST(totals.worked_seconds / 3600 AS DECIMAL(10, 2)) AS worked_hours,
  -- Hours worked out of the estimate, in percent (over 100 when it ran over); empty without one.
  CAST(totals.worked_seconds / 60 * 100 / NULLIF(totals.estimate_minutes, 0) AS DECIMAL(8, 1)) AS worked_hours_percent,
  -- What is left of the open tasks' estimates, and that plus the hours worked (Runrun.it's
  -- "Horas restantes" and "Horas totais"); "Horas %" is the hours worked out of the total.
  CAST(totals.remaining_seconds / 3600 AS DECIMAL(10, 2)) AS remaining_hours,
  CAST((totals.worked_seconds + totals.remaining_seconds) / 3600 AS DECIMAL(10, 2)) AS total_hours,
  CASE WHEN totals.estimated_task_count > 0 THEN
    CAST(totals.worked_seconds * 100 / NULLIF(totals.worked_seconds + totals.remaining_seconds, 0) AS DECIMAL(6, 1))
  END AS hours_percent,
  COALESCE(
    (SELECT project.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= project.created_at AND zone.ends_at > project.created_at),
    CONVERT_TZ(project.created_at, '+00:00', company.time_zone)) AS created_at,
  company.name AS company_name,
  project.id AS project_id,
  client.id AS client_id,
  company.id AS company_id
FROM projects AS project
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = project.company_id
JOIN clients AS client ON client.id = project.client_id
JOIN LATERAL (
  SELECT DATE(COALESCE(
    (SELECT UTC_TIMESTAMP(3) + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= UTC_TIMESTAMP(3) AND zone.ends_at > UTC_TIMESTAMP(3)),
    CONVERT_TZ(UTC_TIMESTAMP(3), '+00:00', company.time_zone))) AS day
) AS company_today ON TRUE
JOIN LATERAL (
  SELECT
    COUNT(*) AS task_count,
    COUNT(CASE WHEN work.is_done THEN 1 END) AS delivered_task_count,
    COUNT(CASE WHEN NOT work.is_done AND NOT work.has_assignee THEN 1 END) AS not_assigned_task_count,
    COUNT(CASE WHEN NOT work.is_done AND work.has_assignee AND work.time_behaviour <> 'counting' THEN 1 END) AS queued_task_count,
    COUNT(CASE WHEN NOT work.is_done AND work.has_assignee AND work.time_behaviour = 'counting' THEN 1 END) AS working_task_count,
    COALESCE(SUM(work.estimate_minutes), 0) AS estimate_minutes,
    COUNT(work.estimate_minutes) AS estimated_task_count,
    COALESCE(SUM(work.worked_seconds), 0) AS worked_seconds,
    -- What is left of each open task's estimate (nothing once it ran over).
    COALESCE(SUM(CASE WHEN NOT work.is_done
      THEN GREATEST(work.estimate_minutes * 60 - work.worked_seconds, 0) END), 0) AS remaining_seconds
  FROM (
    SELECT
      task.estimate_minutes,
      stage.time_behaviour,
      stage.time_behaviour = 'done' AS is_done,
      EXISTS (SELECT 1 FROM task_assignees AS assignee WHERE assignee.task_id = task.id) AS has_assignee,
      COALESCE((SELECT SUM(CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL
                  THEN TIMESTAMPDIFF(SECOND, entry.started_at, UTC_TIMESTAMP(3))
                  ELSE entry.duration_seconds END)
           FROM time_entries AS entry WHERE entry.task_id = task.id), 0) AS worked_seconds
    FROM tasks AS task JOIN board_stages AS stage ON stage.id = task.stage_id
    JOIN projects AS task_project ON task_project.id = task.project_id
    WHERE task.project_id = project.id
  ) AS work
) AS totals ON TRUE;--> statement-breakpoint
CREATE OR REPLACE VIEW `report_project_viewers` AS
SELECT
  project.name AS project,
  CASE WHEN project.is_visible_to_everyone THEN 'Visível para todos'
       ELSE 'Apenas pessoas selecionadas' END AS visibility,
  'Pessoa' AS chosen_kind,
  person.name AS chosen,
  COALESCE(
    (SELECT viewer.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= viewer.created_at AND zone.ends_at > viewer.created_at),
    CONVERT_TZ(viewer.created_at, '+00:00', company.time_zone)) AS chosen_at,
  company.name AS company_name,
  project.id AS project_id,
  person.id AS user_id,
  CAST(NULL AS CHAR(26)) AS team_id,
  company.id AS company_id
FROM project_viewers AS viewer
JOIN projects AS project ON project.id = viewer.project_id
JOIN users AS person ON person.id = viewer.user_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = project.company_id
UNION ALL
SELECT
  project.name AS project,
  CASE WHEN project.is_visible_to_everyone THEN 'Visível para todos'
       ELSE 'Apenas pessoas selecionadas' END AS visibility,
  'Equipe' AS chosen_kind,
  team.name AS chosen,
  COALESCE(
    (SELECT viewer.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= viewer.created_at AND zone.ends_at > viewer.created_at),
    CONVERT_TZ(viewer.created_at, '+00:00', company.time_zone)) AS chosen_at,
  company.name AS company_name,
  project.id AS project_id,
  CAST(NULL AS CHAR(26)) AS user_id,
  team.id AS team_id,
  company.id AS company_id
FROM project_viewer_teams AS viewer
JOIN projects AS project ON project.id = viewer.project_id
JOIN teams AS team ON team.id = viewer.team_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = project.company_id;