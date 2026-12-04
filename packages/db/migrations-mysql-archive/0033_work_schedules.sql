-- When each person is expected to work (Configurações › Usuários, user request 2026-11-29):
-- 1. `user_work_schedules`: one row per person and weekday: Carga horária (`work_minutes`, 0 on a
--    day off), Turno (`starts_at`, `ends_at`) and Intervalo de almoço (`lunch_starts_at`,
--    `lunch_ends_at`), clock times of the company's day. No rows: the default week.
-- 2. `user_time_off`: Férias / folgas, dated periods (both days included) with an optional note.
-- 3. `report_work_schedules`: one row per person and weekday, the default week filled in for
--    people who never had a schedule (8 hours Monday to Friday, 08:00–17:00 with lunch
--    12:00–13:00, weekends off: `defaultWorkSchedule` of @rr/shared says the same).
-- 4. `report_weekly_work_hours`: one row per person, the hours of their week.
-- 5. `report_time_off`: one row per period off, with its calendar days and the work hours it
--    takes from the person's week.
-- No existing table changes here.
--
-- Safe to run again, like 0030 to 0032: the tables are created only if missing, each foreign key and
-- index only while information_schema says it is not there yet, and the views are CREATE OR
-- REPLACE.
CREATE TABLE IF NOT EXISTS `user_time_off` (
	`id` char(26) NOT NULL,
	`user_id` char(26) NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date NOT NULL,
	`note` varchar(500),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `user_time_off_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_work_schedules` (
	`user_id` char(26) NOT NULL,
	`weekday` enum('monday','tuesday','wednesday','thursday','friday','saturday','sunday') NOT NULL,
	`work_minutes` int NOT NULL,
	`starts_at` time,
	`ends_at` time,
	`lunch_starts_at` time,
	`lunch_ends_at` time,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `user_work_schedules_user_id_weekday_pk` PRIMARY KEY(`user_id`,`weekday`)
);
--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_time_off' AND CONSTRAINT_NAME = 'user_time_off_user_id_users_id_fk'), 'ALTER TABLE `user_time_off` ADD CONSTRAINT `user_time_off_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_work_schedules' AND CONSTRAINT_NAME = 'user_work_schedules_user_id_users_id_fk'), 'ALTER TABLE `user_work_schedules` ADD CONSTRAINT `user_work_schedules_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_time_off' AND INDEX_NAME = 'user_time_off_user_id_starts_on_idx'), 'CREATE INDEX `user_time_off_user_id_starts_on_idx` ON `user_time_off` (`user_id`,`starts_on`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- report_work_schedules: one row per person and weekday. The derived `week` table is the seven
-- days with their Portuguese names and the default day; a person without rows gets the default.
CREATE OR REPLACE VIEW `report_work_schedules` AS
SELECT
  person.name AS person,
  person.username AS person_username,
  week.weekday_number AS weekday_number,
  week.weekday_name AS weekday,
  CAST(COALESCE(schedule.work_minutes, week.default_work_minutes) / 60 AS DECIMAL(5, 2)) AS work_hours,
  CASE WHEN schedule.user_id IS NULL THEN week.default_starts_at ELSE schedule.starts_at END AS shift_starts_at,
  CASE WHEN schedule.user_id IS NULL THEN week.default_ends_at ELSE schedule.ends_at END AS shift_ends_at,
  CASE WHEN schedule.user_id IS NULL THEN week.default_lunch_starts_at ELSE schedule.lunch_starts_at END AS lunch_starts_at,
  CASE WHEN schedule.user_id IS NULL THEN week.default_lunch_ends_at ELSE schedule.lunch_ends_at END AS lunch_ends_at,
  CASE WHEN schedule.user_id IS NULL THEN 'Sim' ELSE 'Não' END AS is_default_schedule,
  CASE WHEN person.is_active THEN 'Sim' ELSE 'Não' END AS is_active_person,
  company.name AS company_name,
  person.id AS user_id,
  company.id AS company_id
FROM users AS person
JOIN companies AS company ON company.id = person.company_id
CROSS JOIN (
  SELECT 'monday' AS weekday, 1 AS weekday_number, 'Segunda-feira' AS weekday_name, 480 AS default_work_minutes,
         TIME '08:00' AS default_starts_at, TIME '17:00' AS default_ends_at,
         TIME '12:00' AS default_lunch_starts_at, TIME '13:00' AS default_lunch_ends_at
  UNION ALL SELECT 'tuesday', 2, 'Terça-feira', 480, TIME '08:00', TIME '17:00', TIME '12:00', TIME '13:00'
  UNION ALL SELECT 'wednesday', 3, 'Quarta-feira', 480, TIME '08:00', TIME '17:00', TIME '12:00', TIME '13:00'
  UNION ALL SELECT 'thursday', 4, 'Quinta-feira', 480, TIME '08:00', TIME '17:00', TIME '12:00', TIME '13:00'
  UNION ALL SELECT 'friday', 5, 'Sexta-feira', 480, TIME '08:00', TIME '17:00', TIME '12:00', TIME '13:00'
  UNION ALL SELECT 'saturday', 6, 'Sábado', 0, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'sunday', 7, 'Domingo', 0, NULL, NULL, NULL, NULL
) AS week
LEFT JOIN user_work_schedules AS schedule
  ON schedule.user_id = person.id AND schedule.weekday = week.weekday;--> statement-breakpoint
-- report_weekly_work_hours: one row per person, the sum of their week.
CREATE OR REPLACE VIEW `report_weekly_work_hours` AS
SELECT
  day.person AS person,
  day.person_username AS person_username,
  CAST(SUM(day.work_hours) AS DECIMAL(6, 2)) AS weekly_work_hours,
  CAST(SUM(CASE WHEN day.work_hours > 0 THEN 1 ELSE 0 END) AS UNSIGNED) AS working_days,
  MIN(day.is_default_schedule) AS is_default_schedule,
  MIN(day.is_active_person) AS is_active_person,
  day.company_name AS company_name,
  day.user_id AS user_id,
  day.company_id AS company_id
FROM report_work_schedules AS day
GROUP BY day.user_id, day.person, day.person_username, day.company_name, day.company_id;--> statement-breakpoint
-- report_time_off: one row per period. `work_hours_off` adds the person's hours of each day in
-- the period (their schedule's, or the default's), counting days with a table of 0 to 999
-- (periods are at most 366 days, `timeOffProblems` of @rr/shared).
CREATE OR REPLACE VIEW `report_time_off` AS
SELECT
  person.name AS person,
  person.username AS person_username,
  period.starts_on AS starts_on,
  period.ends_on AS ends_on,
  DATEDIFF(period.ends_on, period.starts_on) + 1 AS calendar_days,
  (SELECT CAST(COALESCE(SUM(day.work_hours), 0) AS DECIMAL(7, 2))
     FROM (SELECT units.n + tens.n * 10 + hundreds.n * 100 AS n
             FROM (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
                   UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) AS units
             CROSS JOIN (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
                   UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) AS tens
             CROSS JOIN (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
                   UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) AS hundreds
          ) AS offset_days
     JOIN report_work_schedules AS day
       ON day.user_id = period.user_id
      AND day.weekday_number = WEEKDAY(period.starts_on + INTERVAL offset_days.n DAY) + 1
     WHERE offset_days.n <= DATEDIFF(period.ends_on, period.starts_on)) AS work_hours_off,
  period.note AS note,
  CASE
    WHEN period.ends_on < company.today THEN 'Passada'
    WHEN period.starts_on > company.today THEN 'Futura'
    ELSE 'Em andamento'
  END AS status,
  CASE WHEN person.is_active THEN 'Sim' ELSE 'Não' END AS is_active_person,
  COALESCE(
    (SELECT period.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= period.created_at AND zone.ends_at > period.created_at),
    CONVERT_TZ(period.created_at, '+00:00', company.time_zone)) AS registered_at,
  company.name AS company_name,
  period.id AS time_off_id,
  person.id AS user_id,
  company.id AS company_id
FROM user_time_off AS period
JOIN users AS person ON person.id = period.user_id
JOIN (SELECT company_row.id, company_row.name, company_row.time_zone,
             DATE(COALESCE(
               (SELECT UTC_TIMESTAMP(3) + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
                  WHERE zone.time_zone = company_row.time_zone AND zone.starts_at <= UTC_TIMESTAMP(3) AND zone.ends_at > UTC_TIMESTAMP(3)),
               CONVERT_TZ(UTC_TIMESTAMP(3), '+00:00', company_row.time_zone))) AS today
      FROM (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
            FROM companies) AS company_row) AS company ON company.id = person.company_id;
