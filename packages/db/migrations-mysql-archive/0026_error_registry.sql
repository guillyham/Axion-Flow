-- The error registry (packages/shared/src/schemas/error-report.ts): every error people run into,
-- recorded by itself so the team can improve the system as it is used.
--
-- The steps, in order:
-- 1. `error_groups` (one row per distinct error, by fingerprint), `error_occurrences` (each time
--    it happened, the newest 50 per group) and `error_group_users` (who ran into each group).
-- 2. `report_errors` (new): one row per distinct error, with readable kind and status, times in
--    the company's time zone and how often and to how many people it happened.
-- No existing table or view changes here.
--
-- Safe to run again, like 0017 to 0025: the tables are created only if missing, each foreign key
-- and index only while information_schema says it is not there yet (MySQL commits each DDL
-- statement on its own), and the view is CREATE OR REPLACE.
-- 1. The tables.
CREATE TABLE IF NOT EXISTS `error_group_users` (
	`group_id` char(26) NOT NULL,
	`user_id` char(26) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `error_group_users_group_id_user_id_pk` PRIMARY KEY(`group_id`,`user_id`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `error_groups` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`fingerprint` char(64) NOT NULL,
	`kind` enum('server_error','browser_error','unhandled_rejection','render_error','api_failure','manual_report') NOT NULL,
	`message` varchar(1000) NOT NULL,
	`top_frame` varchar(500),
	`route` varchar(1000) NOT NULL,
	`status` enum('open','resolved','ignored') NOT NULL DEFAULT 'open',
	`first_seen_at` datetime(3) NOT NULL,
	`last_seen_at` datetime(3) NOT NULL,
	`occurrence_count` int NOT NULL DEFAULT 0,
	`user_count` int NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `error_groups_id` PRIMARY KEY(`id`),
	CONSTRAINT `error_groups_fingerprint_unique` UNIQUE(`fingerprint`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `error_occurrences` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`group_id` char(26) NOT NULL,
	`user_id` char(26),
	`occurred_at` datetime(3) NOT NULL,
	`message` varchar(1000) NOT NULL,
	`stack` text,
	`path` varchar(1000) NOT NULL,
	`method` varchar(10),
	`status_code` smallint,
	`request_id` varchar(100),
	`user_agent` varchar(500),
	`app_build` varchar(100),
	`note` varchar(1000),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `error_occurrences_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_group_users' AND CONSTRAINT_NAME = 'error_group_users_group_id_error_groups_id_fk'), 'ALTER TABLE `error_group_users` ADD CONSTRAINT `error_group_users_group_id_error_groups_id_fk` FOREIGN KEY (`group_id`) REFERENCES `error_groups`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_group_users' AND CONSTRAINT_NAME = 'error_group_users_user_id_users_id_fk'), 'ALTER TABLE `error_group_users` ADD CONSTRAINT `error_group_users_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_groups' AND CONSTRAINT_NAME = 'error_groups_company_id_companies_id_fk'), 'ALTER TABLE `error_groups` ADD CONSTRAINT `error_groups_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_occurrences' AND CONSTRAINT_NAME = 'error_occurrences_company_id_companies_id_fk'), 'ALTER TABLE `error_occurrences` ADD CONSTRAINT `error_occurrences_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_occurrences' AND CONSTRAINT_NAME = 'error_occurrences_group_id_error_groups_id_fk'), 'ALTER TABLE `error_occurrences` ADD CONSTRAINT `error_occurrences_group_id_error_groups_id_fk` FOREIGN KEY (`group_id`) REFERENCES `error_groups`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_occurrences' AND CONSTRAINT_NAME = 'error_occurrences_user_id_users_id_fk'), 'ALTER TABLE `error_occurrences` ADD CONSTRAINT `error_occurrences_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_groups' AND INDEX_NAME = 'error_groups_company_last_seen_idx'), 'CREATE INDEX `error_groups_company_last_seen_idx` ON `error_groups` (`company_id`,`last_seen_at`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_groups' AND INDEX_NAME = 'error_groups_company_count_idx'), 'CREATE INDEX `error_groups_company_count_idx` ON `error_groups` (`company_id`,`occurrence_count`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_occurrences' AND INDEX_NAME = 'error_occurrences_group_occurred_idx'), 'CREATE INDEX `error_occurrences_group_occurred_idx` ON `error_occurrences` (`group_id`,`occurred_at`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'error_occurrences' AND INDEX_NAME = 'error_occurrences_user_occurred_idx'), 'CREATE INDEX `error_occurrences_user_occurred_idx` ON `error_occurrences` (`user_id`,`occurred_at`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- 2. One row per distinct error. The stack stays out: it is long, and the admin screen
--    (Configurações › Erros) shows it.
CREATE OR REPLACE VIEW `report_errors` AS
SELECT
  error_group.message AS error_message,
  CASE error_group.kind
    WHEN 'server_error' THEN 'Erro no servidor'
    WHEN 'browser_error' THEN 'Erro no navegador'
    WHEN 'unhandled_rejection' THEN 'Promessa rejeitada no navegador'
    WHEN 'render_error' THEN 'Erro ao mostrar a tela'
    WHEN 'api_failure' THEN 'Falha ao chamar o servidor'
    WHEN 'manual_report' THEN 'Problema relatado'
  END AS kind,
  error_group.route AS route,
  CASE error_group.status
    WHEN 'open' THEN 'Aberto'
    WHEN 'resolved' THEN 'Resolvido'
    WHEN 'ignored' THEN 'Ignorado'
  END AS status,
  COALESCE(
    (SELECT error_group.first_seen_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= error_group.first_seen_at AND zone.ends_at > error_group.first_seen_at),
    CONVERT_TZ(error_group.first_seen_at, '+00:00', company.time_zone)) AS first_seen_at,
  COALESCE(
    (SELECT error_group.last_seen_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= error_group.last_seen_at AND zone.ends_at > error_group.last_seen_at),
    CONVERT_TZ(error_group.last_seen_at, '+00:00', company.time_zone)) AS last_seen_at,
  error_group.occurrence_count AS occurrence_count,
  error_group.user_count AS user_count,
  error_group.top_frame AS top_frame,
  company.name AS company_name,
  error_group.id AS error_group_id,
  company.id AS company_id
FROM error_groups AS error_group
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = error_group.company_id;
