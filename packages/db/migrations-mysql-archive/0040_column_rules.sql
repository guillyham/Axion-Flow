-- Board column rules ("Regras de colunas", user request 2026-11-29): what a task needs before it
-- may enter a column, such as "an attachment .sql" to enter Entregue, and who moved a task in
-- without it.
-- 1. `board_column_rules`: one row per rule: its board, its column, what it requires and whether it
--    is for every task type.
-- 2. `required_attachment_extensions`: the extensions an attachment rule accepts (".sql"), one row
--    each; any one of them meets the rule.
-- 3. `board_column_rule_task_types`: the task types a rule is for, when not every type.
-- 4. `report_column_rules`: the rules, readable (one row per rule).
-- 5. `report_column_rule_bypasses`: one row per rule a task did not meet when someone with
--    "Mover tarefas sem cumprir os requisitos" moved it in anyway (a `task.column_rules_bypassed`
--    event), so a spreadsheet can count the deliveries without the file.
--
-- The new permission "Mover tarefas sem cumprir os requisitos" (`tasks.move_without_requirements`)
-- needs no rows: Administrador (P.O.) has every permission without grant rows, so it has it from
-- now on, and no other profile gets it until someone turns it on in Configurações › Perfis.
--
-- Safe to run again, like 0030: each step runs only while information_schema says it has not
-- happened yet (prepared from a string, else `DO 0`), and the views are replaced.
CREATE TABLE IF NOT EXISTS `board_column_rules` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`board_id` char(26) NOT NULL,
	`stage_id` char(26) NOT NULL,
	`requirement` enum('attachment_extension') NOT NULL,
	`is_for_every_task_type` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `board_column_rules_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `required_attachment_extensions` (
	`rule_id` char(26) NOT NULL,
	`extension` varchar(17) NOT NULL,
	CONSTRAINT `required_attachment_extensions_rule_id_extension_pk` PRIMARY KEY(`rule_id`,`extension`)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `board_column_rule_task_types` (
	`rule_id` char(26) NOT NULL,
	`task_type_id` char(26) NOT NULL,
	CONSTRAINT `board_column_rule_task_types_rule_id_task_type_id_pk` PRIMARY KEY(`rule_id`,`task_type_id`)
);--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_column_rules' AND CONSTRAINT_NAME = 'board_column_rules_company_id_companies_id_fk'), 'ALTER TABLE `board_column_rules` ADD CONSTRAINT `board_column_rules_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_column_rules' AND CONSTRAINT_NAME = 'board_column_rules_board_id_boards_id_fk'), 'ALTER TABLE `board_column_rules` ADD CONSTRAINT `board_column_rules_board_id_boards_id_fk` FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_column_rules' AND CONSTRAINT_NAME = 'board_column_rules_stage_id_board_stages_id_fk'), 'ALTER TABLE `board_column_rules` ADD CONSTRAINT `board_column_rules_stage_id_board_stages_id_fk` FOREIGN KEY (`stage_id`) REFERENCES `board_stages`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'required_attachment_extensions' AND CONSTRAINT_NAME = 'required_attachment_extensions_rule_id_board_column_rules_id_fk'), 'ALTER TABLE `required_attachment_extensions` ADD CONSTRAINT `required_attachment_extensions_rule_id_board_column_rules_id_fk` FOREIGN KEY (`rule_id`) REFERENCES `board_column_rules`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_column_rule_task_types' AND CONSTRAINT_NAME = 'board_column_rule_task_types_rule_id_board_column_rules_id_fk'), 'ALTER TABLE `board_column_rule_task_types` ADD CONSTRAINT `board_column_rule_task_types_rule_id_board_column_rules_id_fk` FOREIGN KEY (`rule_id`) REFERENCES `board_column_rules`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_column_rule_task_types' AND CONSTRAINT_NAME = 'board_column_rule_task_types_task_type_id_task_types_id_fk'), 'ALTER TABLE `board_column_rule_task_types` ADD CONSTRAINT `board_column_rule_task_types_task_type_id_task_types_id_fk` FOREIGN KEY (`task_type_id`) REFERENCES `task_types`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_column_rules' AND INDEX_NAME = 'board_column_rules_board_stage_idx'), 'CREATE INDEX `board_column_rules_board_stage_idx` ON `board_column_rules` (`board_id`,`stage_id`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_column_rule_task_types' AND INDEX_NAME = 'board_column_rule_task_types_type_idx'), 'CREATE INDEX `board_column_rule_task_types_type_idx` ON `board_column_rule_task_types` (`task_type_id`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- report_column_rules: one row per rule, by name.
CREATE OR REPLACE VIEW `report_column_rules` AS
SELECT
  board.name AS board,
  stage.name AS stage,
  CASE rule.requirement
    WHEN 'attachment_extension' THEN 'Anexo com extensão'
    ELSE rule.requirement
  END AS requirement,
  (SELECT GROUP_CONCAT(required.extension ORDER BY required.extension SEPARATOR ', ')
     FROM required_attachment_extensions AS required WHERE required.rule_id = rule.id)
    AS extensions,
  CASE WHEN rule.is_for_every_task_type THEN 'Todos os tipos' ELSE
    (SELECT GROUP_CONCAT(type.name ORDER BY type.name SEPARATOR ', ')
       FROM board_column_rule_task_types AS ruled
       JOIN task_types AS type ON type.id = ruled.task_type_id
      WHERE ruled.rule_id = rule.id)
  END AS task_types,
  COALESCE(
    (SELECT rule.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= rule.created_at AND zone.ends_at > rule.created_at),
    CONVERT_TZ(rule.created_at, '+00:00', company.time_zone)) AS created_at,
  company.name AS company_name,
  rule.id AS rule_id,
  board.id AS board_id,
  stage.id AS stage_id,
  company.id AS company_id
FROM board_column_rules AS rule
JOIN boards AS board ON board.id = rule.board_id
JOIN board_stages AS stage ON stage.id = rule.stage_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = rule.company_id;--> statement-breakpoint
-- report_column_rule_bypasses: one row per rule not met when a task was moved in anyway.
CREATE OR REPLACE VIEW `report_column_rule_bypasses` AS
SELECT
  task.number AS task_number,
  task.title AS task_title,
  COALESCE(type.name, '(sem tipo)') AS task_type,
  COALESCE(board.name, '(quadro removido)') AS board,
  COALESCE(stage.name, '(etapa removida)') AS stage,
  -- Whether the column is the delivery one (done, not aborted): "entregues sem o anexo exigido".
  CASE WHEN stage.time_behaviour = 'done' AND NOT stage.is_aborted THEN 'Sim' ELSE 'Não' END
    AS is_delivery,
  -- What was missing, in words: "Anexo .sql" (any one of the extensions met the rule).
  CASE bypassed.requirement
    WHEN 'attachment_extension' THEN CONCAT('Anexo ',
      REPLACE(REPLACE(REPLACE(CAST(bypassed.extensions AS CHAR), '[', ''), ']', ''), '"', ''))
    ELSE bypassed.requirement
  END AS missing,
  CASE bypass.actor_type
    WHEN 'user' THEN COALESCE(person.name, '(pessoa removida)')
    WHEN 'service' THEN CONCAT('Token: ', COALESCE(token.name, bypass.actor_id))
    WHEN 'importer' THEN 'Importação do Runrun.it'
    WHEN 'rule' THEN 'Regra automática'
    WHEN 'system' THEN 'Sistema'
    ELSE bypass.actor_type
  END AS moved_by,
  COALESCE(
    (SELECT bypass.occurred_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= bypass.occurred_at AND zone.ends_at > bypass.occurred_at),
    CONVERT_TZ(bypass.occurred_at, '+00:00', company.time_zone)) AS moved_at,
  company.name AS company_name,
  task.id AS task_id,
  board.id AS board_id,
  stage.id AS stage_id,
  bypassed.rule_id AS rule_id,
  CASE WHEN bypass.actor_type = 'user' THEN bypass.actor_id END AS moved_by_user_id,
  bypass.id AS event_id,
  company.id AS company_id
FROM events AS bypass
JOIN JSON_TABLE(bypass.payload, '$.rules[*]' COLUMNS (
  rule_id CHAR(26) PATH '$.ruleId',
  requirement VARCHAR(40) PATH '$.requirement.kind',
  extensions JSON PATH '$.requirement.extensions'
)) AS bypassed
JOIN tasks AS task ON task.id = bypass.entity_id AND task.company_id = bypass.company_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = bypass.company_id
LEFT JOIN task_types AS type ON type.id = task.type_id
LEFT JOIN board_stages AS stage ON stage.id = bypass.payload->>'$.stageId'
LEFT JOIN boards AS board ON board.id = stage.board_id
LEFT JOIN users AS person ON bypass.actor_type = 'user' AND person.id = bypass.actor_id
LEFT JOIN api_tokens AS token ON bypass.actor_type = 'service' AND token.id = bypass.actor_id
WHERE bypass.type = 'task.column_rules_bypassed';
