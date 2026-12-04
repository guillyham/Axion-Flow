CREATE TABLE `webhook_deliveries` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`webhook_id` char(26) NOT NULL,
	`event_id` char(26) NOT NULL,
	`status` enum('queued','sending','succeeded','failed','skipped') NOT NULL DEFAULT 'queued',
	`attempts` int NOT NULL DEFAULT 0,
	`cycle_attempts` int NOT NULL DEFAULT 0,
	`next_attempt_at` datetime(3) NOT NULL,
	`lease_until` datetime(3),
	`attempt_token` char(26),
	`last_status_code` int,
	`last_error` varchar(500),
	`completed_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `webhook_deliveries_id` PRIMARY KEY(`id`),
	CONSTRAINT `webhook_deliveries_event_unique` UNIQUE(`webhook_id`,`event_id`)
);
--> statement-breakpoint
CREATE TABLE `webhooks` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`name` varchar(255) NOT NULL,
	`url` varchar(2048) NOT NULL,
	`bot_user_id` char(26) NOT NULL,
	`event_types` json NOT NULL,
	`signing_secret_encrypted` varchar(512) NOT NULL,
	`is_active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `webhooks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `permission_profiles` ADD `is_read_only` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `is_bot` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `webhook_deliveries` ADD CONSTRAINT `webhook_deliveries_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `webhook_deliveries` ADD CONSTRAINT `webhook_deliveries_webhook_id_webhooks_id_fk` FOREIGN KEY (`webhook_id`) REFERENCES `webhooks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `webhook_deliveries` ADD CONSTRAINT `webhook_deliveries_event_id_events_id_fk` FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `webhooks` ADD CONSTRAINT `webhooks_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `webhooks` ADD CONSTRAINT `webhooks_bot_user_id_users_id_fk` FOREIGN KEY (`bot_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `webhook_deliveries_due_idx` ON `webhook_deliveries` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `webhook_deliveries_company_hook_idx` ON `webhook_deliveries` (`company_id`,`webhook_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhooks_company_active_idx` ON `webhooks` (`company_id`,`is_active`);
--> statement-breakpoint
CREATE OR REPLACE VIEW `report_people` AS
SELECT
  person.name AS name,
  person.username AS username,
  person.email AS email,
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
         THEN counted_timer_seconds(entry.user_id, entry.company_id, entry.started_at, UTC_TIMESTAMP(3))
         ELSE entry.duration_seconds END), 0) / 3600 AS DECIMAL(10, 2))
     FROM time_entries AS entry WHERE entry.user_id = person.id) AS worked_hours,
  CASE WHEN person.is_bot THEN 'Sim' ELSE 'Não' END AS is_bot,
  person.locale AS language,
  COALESCE(person.time_zone, company.time_zone) AS time_zone,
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
--> statement-breakpoint
CREATE OR REPLACE VIEW `report_permission_profiles` AS
SELECT
  profile.name AS profile,
  profile.description AS description,
  CASE profile.built_in_role
    WHEN 'admin' THEN 'Administrador'
    WHEN 'manager' THEN 'Gestor'
    WHEN 'member' THEN 'Membro'
    WHEN 'guest' THEN 'Convidado'
    ELSE NULL
  END AS built_in_for_role,
  CASE WHEN profile.built_in_role IS NULL THEN 'Não' ELSE 'Sim' END AS is_built_in,
  (SELECT COUNT(*) FROM users AS person WHERE person.profile_id = profile.id AND NOT person.is_bot) AS people_count,
  (SELECT GROUP_CONCAT(person.name ORDER BY person.name SEPARATOR ', ')
     FROM users AS person WHERE person.profile_id = profile.id AND NOT person.is_bot) AS people,
  CASE
    WHEN profile.built_in_role = 'admin' THEN 'Todas'
    ELSE (SELECT GROUP_CONCAT(grant_row.permission_key ORDER BY grant_row.permission_key SEPARATOR ', ')
            FROM permission_profile_grants AS grant_row WHERE grant_row.profile_id = profile.id)
  END AS permissions,
  CASE WHEN profile.is_read_only THEN 'Sim' ELSE 'Não' END AS is_read_only,
  (SELECT COUNT(*) FROM users person WHERE person.profile_id=profile.id AND person.is_bot) AS bot_count,
  company.name AS company_name,
  profile.id AS profile_id,
  company.id AS company_id
FROM permission_profiles AS profile
JOIN companies AS company ON company.id = profile.company_id;
--> statement-breakpoint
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
  ON schedule.user_id = person.id AND schedule.weekday = week.weekday
WHERE NOT person.is_bot;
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
WHERE NOT u.is_bot AND b.is_sprint AND b.sprint_starts_on IS NOT NULL AND b.sprint_ends_on IS NOT NULL;
--> statement-breakpoint
CREATE VIEW report_webhooks AS
SELECT hook.name AS webhook, bot.name AS bot,
  CASE WHEN hook.is_active THEN 'Sim' ELSE 'Não' END AS is_active,
  JSON_LENGTH(hook.event_types) AS event_type_count,
  hook.created_at AS created_at_utc, hook.updated_at AS updated_at_utc,
  hook.id AS webhook_id, bot.id AS bot_user_id, hook.company_id
FROM webhooks hook JOIN users bot ON bot.id=hook.bot_user_id;
--> statement-breakpoint
CREATE VIEW report_webhook_deliveries AS
SELECT hook.name AS webhook, bot.name AS bot, event.type AS event_type,
  delivery.status, delivery.attempts, delivery.cycle_attempts,
  delivery.last_status_code, delivery.last_error,
  delivery.next_attempt_at AS next_attempt_at_utc,
  delivery.completed_at AS completed_at_utc,
  delivery.created_at AS created_at_utc, delivery.updated_at AS updated_at_utc,
  delivery.id AS delivery_id, hook.id AS webhook_id, event.id AS event_id,
  delivery.company_id
FROM webhook_deliveries delivery JOIN webhooks hook ON hook.id=delivery.webhook_id
JOIN users bot ON bot.id=hook.bot_user_id JOIN events event ON event.id=delivery.event_id;
