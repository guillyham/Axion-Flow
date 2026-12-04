ALTER TABLE `board_column_rules` MODIFY COLUMN `requirement` enum('attachment_extension','description_text') NOT NULL;--> statement-breakpoint
ALTER TABLE `board_column_rules` ADD `required_text` varchar(255);
--> statement-breakpoint
-- Both counters and moves use visible description text and literal, case-insensitive matching.
CREATE FUNCTION column_description_contains(description_html MEDIUMTEXT, required_text VARCHAR(255))
RETURNS BOOLEAN DETERMINISTIC NO SQL SQL SECURITY INVOKER
BEGIN
  DECLARE plain_text MEDIUMTEXT;
  DECLARE needle VARCHAR(255);
  IF required_text IS NULL OR TRIM(required_text) = '' THEN RETURN FALSE; END IF;
  SET plain_text = REGEXP_REPLACE(COALESCE(description_html, ''),
    '<br[[:space:]]*/?>|</(p|div|li|ul|ol|h[1-6]|blockquote|pre|tr)>', ' ', 1, 0, 'i');
  SET plain_text = REGEXP_REPLACE(plain_text, '<("[^"]*"|''[^'']*''|[^''">])*>', '');
  -- Sanitized descriptions encode these entities. Decode ampersand last to avoid double decoding.
  SET plain_text = REPLACE(plain_text, '&nbsp;', ' ');
  SET plain_text = REPLACE(plain_text, '&lt;', '<');
  SET plain_text = REPLACE(plain_text, '&gt;', '>');
  SET plain_text = REPLACE(plain_text, '&quot;', '"');
  SET plain_text = REPLACE(plain_text, '&#39;', '''');
  SET plain_text = REPLACE(plain_text, '&#x27;', '''');
  SET plain_text = REPLACE(plain_text, '&apos;', '''');
  SET plain_text = REPLACE(plain_text, '&amp;', '&');
  SET plain_text = LOWER(TRIM(REGEXP_REPLACE(plain_text, '[[:space:]]+', ' ')));
  SET needle = LOWER(TRIM(REGEXP_REPLACE(required_text, '[[:space:]]+', ' ')));
  -- Binary comparison preserves literal accents/punctuation after case normalization.
  RETURN LOCATE(CAST(needle AS BINARY), CAST(plain_text AS BINARY)) > 0;
END;

--> statement-breakpoint
CREATE OR REPLACE VIEW `report_column_rules` AS
SELECT
  board.name AS board,
  stage.name AS stage,
  CASE rule.requirement
    WHEN 'attachment_extension' THEN 'Anexo com extensão'
    WHEN 'description_text' THEN 'Texto na descrição'
    ELSE rule.requirement
  END AS requirement,
  (SELECT GROUP_CONCAT(required.extension ORDER BY required.extension SEPARATOR ', ')
     FROM required_attachment_extensions AS required WHERE required.rule_id = rule.id)
    AS extensions,
  rule.required_text AS required_text,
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
    WHEN 'description_text' THEN CONCAT('Texto na descrição: ', bypassed.required_text)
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
  extensions JSON PATH '$.requirement.extensions',
  required_text VARCHAR(255) PATH '$.requirement.text' NULL ON EMPTY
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
