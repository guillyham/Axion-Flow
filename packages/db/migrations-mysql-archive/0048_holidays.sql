CREATE TABLE `holidays` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`user_id` char(26),
	`name` varchar(200) NOT NULL,
	`holiday_on` date NOT NULL,
	`is_annual` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `holidays_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `holidays` ADD CONSTRAINT `holidays_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `holidays` ADD CONSTRAINT `holidays_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `holidays_company_user_day_idx` ON `holidays` (`company_id`,`user_id`,`holiday_on`);
--> statement-breakpoint
-- Apply both calendars to live SQL timer totals; preserve finished entries.
DROP FUNCTION IF EXISTS counted_timer_seconds;--> statement-breakpoint
CREATE FUNCTION counted_timer_seconds(
  timer_user_id CHAR(26), timer_company_id CHAR(26), activation_start DATETIME(3), activation_end DATETIME(3)
) RETURNS BIGINT
READS SQL DATA
SQL SECURITY DEFINER
BEGIN
  DECLARE zone_name VARCHAR(100);
  DECLARE local_day DATE;
  DECLARE last_day DATE;
  DECLARE work_minutes INT;
  DECLARE shift_start INT;
  DECLARE shift_end INT;
  DECLARE lunch_start INT;
  DECLARE lunch_end INT;
  DECLARE shift_seconds BIGINT;
  DECLARE lunch_seconds BIGINT;
  DECLARE total_seconds BIGINT DEFAULT 0;
  IF activation_start IS NULL OR activation_end <= activation_start THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM user_work_schedules WHERE user_id = timer_user_id)
     AND NOT EXISTS (SELECT 1 FROM user_time_off WHERE user_id = timer_user_id)
     AND NOT EXISTS (SELECT 1 FROM holidays WHERE company_id = timer_company_id
                     AND (user_id IS NULL OR user_id = timer_user_id)) THEN
    RETURN GREATEST(0, TIMESTAMPDIFF(SECOND, '1000-01-01', activation_end) - TIMESTAMPDIFF(SECOND, '1000-01-01', activation_start));
  END IF;
  SELECT COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') INTO zone_name FROM companies WHERE id = timer_company_id;
  SELECT DATE(COALESCE(
    (SELECT activation_start + INTERVAL utc_offset_minutes MINUTE FROM time_zone_offsets
      WHERE time_zone = zone_name AND starts_at <= activation_start AND ends_at > activation_start),
    CONVERT_TZ(activation_start, '+00:00', zone_name))) INTO local_day;
  SELECT DATE(COALESCE(
    (SELECT activation_end + INTERVAL utc_offset_minutes MINUTE FROM time_zone_offsets
      WHERE time_zone = zone_name AND starts_at <= activation_end AND ends_at > activation_end),
    CONVERT_TZ(activation_end, '+00:00', zone_name))) INTO last_day;
  WHILE local_day <= last_day DO
    IF NOT EXISTS (SELECT 1 FROM user_time_off WHERE user_id = timer_user_id
                   AND starts_on <= local_day AND ends_on >= local_day)
       AND NOT EXISTS (SELECT 1 FROM holidays WHERE company_id = timer_company_id
                       AND (user_id IS NULL OR user_id = timer_user_id)
                       AND (holiday_on = local_day OR (is_annual AND DATE_FORMAT(holiday_on, '%m-%d') = DATE_FORMAT(local_day, '%m-%d')))) THEN
      SET work_minutes = NULL;
      SET shift_start = NULL;
      SET shift_end = NULL;
      SET lunch_start = NULL;
      SET lunch_end = NULL;
      SELECT schedule.work_minutes, TIME_TO_SEC(starts_at), TIME_TO_SEC(ends_at),
             TIME_TO_SEC(lunch_starts_at), TIME_TO_SEC(lunch_ends_at)
        INTO work_minutes, shift_start, shift_end, lunch_start, lunch_end
        FROM user_work_schedules AS schedule WHERE user_id = timer_user_id
          AND weekday = ELT(WEEKDAY(local_day) + 1, 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday');
      IF work_minutes IS NULL OR work_minutes > 0 THEN
        IF shift_start IS NULL OR shift_end IS NULL THEN
          SET shift_start = 0;
          SET shift_end = 86400;
          SET lunch_start = NULL;
          SET lunch_end = NULL;
        END IF;
        SELECT COALESCE(SUM(GREATEST(0,
          TIMESTAMPDIFF(SECOND, '1000-01-01', LEAST(activation_end, zone.ends_at,
            TIMESTAMP(local_day) + INTERVAL shift_end SECOND - INTERVAL zone.utc_offset_minutes MINUTE)) -
          TIMESTAMPDIFF(SECOND, '1000-01-01', GREATEST(activation_start, zone.starts_at,
            TIMESTAMP(local_day) + INTERVAL shift_start SECOND - INTERVAL zone.utc_offset_minutes MINUTE))
        )), 0) INTO shift_seconds FROM time_zone_offsets AS zone WHERE zone.time_zone = zone_name
          AND zone.starts_at < activation_end AND zone.ends_at > activation_start;
        SET lunch_seconds = 0;
        IF lunch_start IS NOT NULL AND lunch_end IS NOT NULL THEN
          SELECT COALESCE(SUM(GREATEST(0,
            TIMESTAMPDIFF(SECOND, '1000-01-01', LEAST(activation_end, zone.ends_at,
              TIMESTAMP(local_day) + INTERVAL lunch_end SECOND - INTERVAL zone.utc_offset_minutes MINUTE)) -
            TIMESTAMPDIFF(SECOND, '1000-01-01', GREATEST(activation_start, zone.starts_at,
              TIMESTAMP(local_day) + INTERVAL lunch_start SECOND - INTERVAL zone.utc_offset_minutes MINUTE))
          )), 0) INTO lunch_seconds FROM time_zone_offsets AS zone WHERE zone.time_zone = zone_name
            AND zone.starts_at < activation_end AND zone.ends_at > activation_start;
        END IF;
        SET total_seconds = total_seconds + shift_seconds - lunch_seconds;
      END IF;
    END IF;
    SET local_day = local_day + INTERVAL 1 DAY;
  END WHILE;
  RETURN GREATEST(0, total_seconds);
END;--> statement-breakpoint
CREATE OR REPLACE VIEW report_holidays AS
SELECT COALESCE(person.name, 'Todos os usuários') AS person,
       holiday.name, holiday.holiday_on AS holiday_date,
       CASE WHEN holiday.is_annual THEN 'Sim' ELSE 'Não' END AS is_annual,
       company.name AS company_name,
       holiday.id AS holiday_id, holiday.user_id, holiday.company_id
FROM holidays AS holiday
JOIN companies AS company ON company.id = holiday.company_id
LEFT JOIN users AS person ON person.id = holiday.user_id;
