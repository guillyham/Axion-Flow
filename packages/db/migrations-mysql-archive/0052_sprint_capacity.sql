-- This unreleased branch follows 0051 so databases that already have personal automations upgrade too.
-- Atomic table definitions and a guarded column addition make a bookkeeping replay safe.
CREATE TABLE IF NOT EXISTS `team_task_types` (
  `company_id` char(26) NOT NULL,
  `team_id` char(26) NOT NULL,
  `task_type_id` char(26) NOT NULL,
  CONSTRAINT `team_task_types_team_id_task_type_id_pk` PRIMARY KEY(`team_id`,`task_type_id`),
  CONSTRAINT `team_task_types_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action,
  CONSTRAINT `team_task_types_team_id_teams_id_fk` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE cascade ON UPDATE no action,
  CONSTRAINT `team_task_types_task_type_id_task_types_id_fk` FOREIGN KEY (`task_type_id`) REFERENCES `task_types`(`id`) ON DELETE cascade ON UPDATE no action,
  INDEX `team_task_types_task_type_id_idx` (`task_type_id`)
);
--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'boards' AND COLUMN_NAME = 'is_sprint'), 'ALTER TABLE `boards` ADD `is_sprint` boolean DEFAULT false NOT NULL', 'DO 0');
--> statement-breakpoint
PREPARE rr_step FROM @rr_step;
--> statement-breakpoint
EXECUTE rr_step;
--> statement-breakpoint
DEALLOCATE PREPARE rr_step;
--> statement-breakpoint
DROP FUNCTION IF EXISTS sprint_capacity_minutes;
--> statement-breakpoint
-- Mirrors packages/shared/src/sprint-capacity.ts for the readable spreadsheet view.
CREATE FUNCTION sprint_capacity_minutes(person_id CHAR(26), company_id CHAR(26), starts_on DATE, ends_on DATE)
RETURNS BIGINT READS SQL DATA SQL SECURITY INVOKER
BEGIN
  DECLARE current_day DATE;
  DECLARE total_minutes BIGINT DEFAULT 0;
  DECLARE has_schedule BOOLEAN;
  IF starts_on IS NULL OR ends_on IS NULL OR ends_on < starts_on THEN RETURN NULL; END IF;
  SET current_day = starts_on;
  SET has_schedule = EXISTS(SELECT 1 FROM user_work_schedules s WHERE s.user_id = person_id);
  WHILE current_day <= ends_on DO
    IF NOT EXISTS(SELECT 1 FROM user_time_off t WHERE t.user_id=person_id AND t.starts_on<=current_day AND t.ends_on>=current_day)
       AND NOT EXISTS(SELECT 1 FROM holidays h WHERE h.company_id=company_id AND (h.user_id IS NULL OR h.user_id=person_id)
         AND ((NOT h.is_annual AND h.holiday_on=current_day) OR (h.is_annual AND DATE_FORMAT(h.holiday_on,'%m-%d')=DATE_FORMAT(current_day,'%m-%d')))) THEN
      IF has_schedule THEN
        SET total_minutes = total_minutes + COALESCE((SELECT GREATEST(0,s.work_minutes) FROM user_work_schedules s
          WHERE s.user_id=person_id AND s.weekday=ELT(WEEKDAY(current_day)+1,'monday','tuesday','wednesday','thursday','friday','saturday','sunday')),0);
      ELSEIF WEEKDAY(current_day)<5 THEN
        SET total_minutes = total_minutes + 480;
      END IF;
    END IF;
    IF current_day = ends_on THEN RETURN total_minutes; END IF;
    SET current_day = current_day + INTERVAL 1 DAY;
  END WHILE;
  RETURN total_minutes;
END;
--> statement-breakpoint
CREATE OR REPLACE VIEW report_sprint_capacity AS
SELECT b.name AS board, u.name AS person, b.sprint_starts_on, b.sprint_ends_on,
  sprint_capacity_minutes(u.id,b.company_id,b.sprint_starts_on,b.sprint_ends_on)/60.0 AS capacity_hours,
  COALESCE(allocation.allocated_minutes,0)/60.0 AS allocated_hours,
  (sprint_capacity_minutes(u.id,b.company_id,b.sprint_starts_on,b.sprint_ends_on)-COALESCE(allocation.allocated_minutes,0))/60.0 AS free_hours,
  b.id AS board_id, u.id AS user_id, b.company_id
FROM boards b JOIN (
  SELECT board_id,user_id FROM board_members
  UNION SELECT bt.board_id,tm.user_id FROM board_teams bt JOIN team_members tm ON tm.team_id=bt.team_id
) participants ON participants.board_id=b.id JOIN users u ON u.id=participants.user_id AND u.company_id=b.company_id
LEFT JOIN (
  -- A task charges its full estimate to each assignee; the sprint pool itself counts it once.
  SELECT t.board_id,a.user_id,SUM(t.estimate_minutes) AS allocated_minutes
  FROM tasks t JOIN board_stages s ON s.id=t.stage_id JOIN task_assignees a ON a.task_id=t.id
  WHERE NOT s.is_aborted GROUP BY t.board_id,a.user_id
) allocation ON allocation.board_id=b.id AND allocation.user_id=u.id
WHERE b.is_sprint AND b.sprint_starts_on IS NOT NULL AND b.sprint_ends_on IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE VIEW report_team_task_types AS
SELECT t.name AS team,tt.name AS task_type,link.team_id,link.task_type_id,link.company_id
FROM team_task_types link JOIN teams t ON t.id=link.team_id JOIN task_types tt ON tt.id=link.task_type_id;

--> statement-breakpoint
CREATE OR REPLACE VIEW `report_boards` AS
SELECT
  board.name AS board,
  CASE WHEN board.is_sprint THEN 'Sim' ELSE 'Não' END AS is_sprint,
  (SELECT GROUP_CONCAT(team.name ORDER BY team.name SEPARATOR ', ')
     FROM board_teams AS access JOIN teams AS team ON team.id = access.team_id
     WHERE access.board_id = board.id) AS teams,
  (SELECT COUNT(*) FROM board_teams AS access WHERE access.board_id = board.id) AS team_count,
  (SELECT GROUP_CONCAT(stage.name ORDER BY stage.position SEPARATOR ' → ')
     FROM board_stages AS stage WHERE stage.board_id = board.id) AS stages,
  (SELECT COUNT(*) FROM board_stages AS stage WHERE stage.board_id = board.id) AS stage_count,
  (SELECT COUNT(*) FROM tasks AS task
     WHERE task.board_id = board.id) AS task_count,
  (SELECT COUNT(*) FROM tasks AS task JOIN board_stages AS stage ON stage.id = task.stage_id
     WHERE task.board_id = board.id
       AND stage.time_behaviour <> 'done') AS open_task_count,
  (SELECT COUNT(*) FROM board_members AS member WHERE member.board_id = board.id) AS member_count,
  CASE WHEN board.is_locked THEN 'Sim' ELSE 'Não' END AS is_locked,
  -- The sprint's first and last day as people set them (Quadros › ⋯ › Datas do sprint); empty
  -- when nobody did (the charts then infer them).
  board.sprint_starts_on AS sprint_starts_on,
  board.sprint_ends_on AS sprint_ends_on,
  COALESCE(
    (SELECT board.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= board.created_at AND zone.ends_at > board.created_at),
    CONVERT_TZ(board.created_at, '+00:00', company.time_zone)) AS created_at,
  company.name AS company_name,
  board.id AS board_id,
  company.id AS company_id
FROM boards AS board
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = board.company_id;
