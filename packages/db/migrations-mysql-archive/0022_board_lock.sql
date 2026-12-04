-- Quadros › ⋯ › Bloquear: a locked board accepts nothing new (no task, no column), while the
-- tasks already on it can still be worked on. Every board starts unlocked.
-- Safe to run again after a stop halfway (like 0021): each column is added only while
-- information_schema says it is not there yet; the views are created or replaced.
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'boards' AND COLUMN_NAME = 'is_locked'), 'ALTER TABLE `boards` ADD `is_locked` boolean DEFAULT false NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;
--> statement-breakpoint
-- report_boards says which boards are locked ("Sim" / "Não"), like the other yes/no columns.
-- Created again as a whole, which also refreshes MySQL's stored column details after the ALTER.
CREATE OR REPLACE VIEW `report_boards` AS
SELECT
  board.name AS board,
  team.name AS team,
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
  COALESCE(
    (SELECT board.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= board.created_at AND zone.ends_at > board.created_at),
    CONVERT_TZ(board.created_at, '+00:00', company.time_zone)) AS created_at,
  company.name AS company_name,
  board.id AS board_id,
  team.id AS team_id,
  company.id AS company_id
FROM boards AS board
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = board.company_id
LEFT JOIN teams AS team ON team.id = board.team_id;
--> statement-breakpoint
-- report_task_history reads `boards`; created again unchanged (as 0021_task_estimates left it), because
-- the ALTER above leaves MySQL's stored column details of that view stale (`done_by` read as NOT
-- NULL; see 0017 step 8).
CREATE OR REPLACE VIEW `report_task_history` AS
SELECT
  -- A deleted task's row is gone (hard delete, migration 0016); its number and title then come
  -- from its own events: the snapshot in `task.deleted` (`snapshot.title`), else (older deletions
  -- carry only the number) the last title its creation, edits or imports gave it.
  CAST(COALESCE(task.number, deletion.payload->>'$.number', creation.payload->>'$.after.number')
       AS SIGNED) AS task_number,
  COALESCE(task.title, deletion.payload->>'$.snapshot.title', deletion.payload->>'$.title',
           last_title.payload->>'$.after.title') AS task_title,
  CASE WHEN task.id IS NULL THEN 'Sim' ELSE 'Não' END AS is_task_deleted,
  CASE event.actor_type
    WHEN 'user' THEN COALESCE(actor_person.name, '(pessoa removida)')
    WHEN 'service' THEN CONCAT('Token: ', COALESCE(actor_token.name, event.actor_id))
    WHEN 'importer' THEN 'Importação do Runrun.it'
    WHEN 'rule' THEN 'Regra automática'
    WHEN 'system' THEN 'Sistema'
    ELSE event.actor_type
  END AS done_by,
  COALESCE(
    (SELECT event.occurred_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= event.occurred_at AND zone.ends_at > event.occurred_at),
    CONVERT_TZ(event.occurred_at, '+00:00', company.time_zone)) AS happened_at,
  CASE
    WHEN event.type = 'task.created' THEN 'Criou a tarefa'
    WHEN event.type = 'task.imported' AND JSON_TYPE(event.payload->'$.before') = 'NULL'
      THEN 'Importou do Runrun.it'
    WHEN event.type = 'task.imported' THEN 'Atualizou pela importação'
    WHEN event.type = 'task.updated' THEN CONCAT('Alterou ', CONCAT_WS(', ',
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.title'), 'título', NULL),
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.description'), 'descrição', NULL),
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.projectId'), 'projeto', NULL),
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.typeId'), 'tipo', NULL),
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.desiredStartAt'), 'início desejado', NULL),
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.desiredDueAt'), 'entrega desejada', NULL),
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.isUrgent'), 'urgência', NULL),
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.estimateMinutes'), 'estimativa', NULL),
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.isOngoing'), 'contínua', NULL)))
    WHEN event.type = 'task.moved' AND event.payload->>'$.fromBoardId' <> event.payload->>'$.toBoardId'
      THEN 'Mudou de quadro'
    WHEN event.type = 'task.moved' AND event.payload->>'$.fromStageId' = event.payload->>'$.toStageId'
      THEN 'Mudou a ordem'
    WHEN event.type = 'task.moved' AND to_stage.time_behaviour = 'done'
      AND NOT COALESCE(from_stage.time_behaviour = 'done', FALSE) THEN 'Entregou'
    WHEN event.type = 'task.moved' AND from_stage.time_behaviour = 'done'
      AND NOT COALESCE(to_stage.time_behaviour = 'done', FALSE) THEN 'Reabriu'
    WHEN event.type = 'task.moved' THEN 'Mudou de etapa'
    WHEN event.type = 'task.assigned' THEN 'Alocou'
    WHEN event.type = 'task.unassigned' THEN 'Tirou dos alocados'
    WHEN event.type = 'task.tags_set' THEN 'Alterou as tags'
    WHEN event.type = 'task.deleted' THEN 'Apagou a tarefa'
    WHEN event.type = 'task.cloned' THEN 'Clonada de outra tarefa'
    WHEN event.type = 'task.chain_set' THEN 'Redefiniu a cadeia'
    WHEN event.type = 'task.chain_round_started' THEN 'Começou nova rodada da cadeia'
    -- Another task this one pointed at was deleted (migration 0016); `from_value` is its number.
    WHEN event.type = 'task.link_cut' AND event.payload->>'$.link' = 'created_from'
      THEN 'Tarefa de origem apagada'
    WHEN event.type = 'task.link_cut' AND event.payload->>'$.link' = 'main_task'
      THEN 'Tarefa principal apagada'
    WHEN event.type = 'task.link_cut' AND event.payload->>'$.link' = 'followup'
      THEN 'Tarefa seguinte apagada'
    WHEN event.type = 'followup.created' THEN 'Criada pela cadeia'
    WHEN event.type = 'comment.created' AND JSON_CONTAINS_PATH(event.payload, 'one', '$.copyOf')
      THEN 'Recebeu um comentário copiado'
    WHEN event.type = 'comment.created' THEN 'Comentou'
    WHEN event.type = 'comment.edited' THEN 'Editou um comentário'
    WHEN event.type = 'comment.deleted' THEN 'Apagou um comentário'
    WHEN event.type = 'comment.imported' THEN 'Importou um comentário'
    WHEN event.type = 'attachment.created' THEN 'Anexou um arquivo'
    WHEN event.type = 'attachment.deleted' THEN 'Apagou um anexo'
    ELSE event.type
  END AS action,
  -- task.updated: the value of the first changed field among title, project, type, dates, urgency,
  -- estimate and ongoing.
  CASE
    WHEN event.type = 'task.moved' AND event.payload->>'$.fromBoardId' <> event.payload->>'$.toBoardId'
      THEN CONCAT(COALESCE(from_board.name, '(quadro removido)'), ' › ',
                  COALESCE(from_stage.name, '(etapa removida)'))
    WHEN event.type = 'task.moved' THEN COALESCE(from_stage.name, '(etapa removida)')
    WHEN event.type = 'task.unassigned' THEN COALESCE(person.name, '(pessoa removida)')
    WHEN event.type = 'task.tags_set' THEN
      (SELECT GROUP_CONCAT(tag.name ORDER BY tag.name SEPARATOR ', ') FROM tags AS tag
         WHERE tag.company_id = event.company_id
           AND JSON_CONTAINS(event.payload->'$.before', JSON_QUOTE(tag.id)))
    WHEN event.type = 'followup.created' THEN CONCAT('#', main_task.number)
    WHEN event.type = 'task.cloned' THEN CONCAT('#', event.payload->>'$.fromNumber')
    WHEN event.type = 'task.link_cut' THEN CONCAT('#', event.payload->>'$.deletedTaskNumber')
    WHEN event.type <> 'task.updated' THEN NULL
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.before.title') THEN event.payload->>'$.before.title'
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.before.projectId')
      THEN COALESCE(before_project.name, '(nenhum)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.before.typeId')
      THEN COALESCE(before_type.name, '(nenhum)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.before.desiredStartAt')
      THEN COALESCE(DATE_FORMAT(COALESCE(
    (SELECT CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.before.desiredStartAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)) + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.before.desiredStartAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)) AND zone.ends_at > CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.before.desiredStartAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3))),
    CONVERT_TZ(CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.before.desiredStartAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)), '+00:00', company.time_zone)), '%d/%m/%Y %H:%i'), '(sem data)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.before.desiredDueAt')
      THEN COALESCE(DATE_FORMAT(COALESCE(
    (SELECT CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.before.desiredDueAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)) + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.before.desiredDueAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)) AND zone.ends_at > CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.before.desiredDueAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3))),
    CONVERT_TZ(CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.before.desiredDueAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)), '+00:00', company.time_zone)), '%d/%m/%Y %H:%i'), '(sem data)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.before.isUrgent')
      THEN CASE WHEN event.payload->>'$.before.isUrgent' = 'true' THEN 'Sim' ELSE 'Não' END
    -- An estimate as hours and minutes (1h30), the way the task screen shows it.
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.before.estimateMinutes')
      THEN COALESCE(CONCAT(
        FLOOR(NULLIF(event.payload->>'$.before.estimateMinutes', 'null') / 60), 'h',
        LPAD(MOD(NULLIF(event.payload->>'$.before.estimateMinutes', 'null'), 60), 2, '0')),
        '(sem estimativa)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.before.isOngoing')
      THEN CASE WHEN event.payload->>'$.before.isOngoing' = 'true' THEN 'Sim' ELSE 'Não' END
  END AS from_value,
  CASE
    WHEN event.type IN ('task.created', 'task.imported') THEN created_stage.name
    WHEN event.type = 'task.moved' AND event.payload->>'$.fromBoardId' <> event.payload->>'$.toBoardId'
      THEN CONCAT(COALESCE(to_board.name, '(quadro removido)'), ' › ',
                  COALESCE(to_stage.name, '(etapa removida)'))
    WHEN event.type = 'task.moved' THEN COALESCE(to_stage.name, '(etapa removida)')
    WHEN event.type = 'task.assigned' THEN COALESCE(person.name, '(pessoa removida)')
    WHEN event.type = 'task.tags_set' THEN
      (SELECT GROUP_CONCAT(tag.name ORDER BY tag.name SEPARATOR ', ') FROM tags AS tag
         WHERE tag.company_id = event.company_id
           AND JSON_CONTAINS(event.payload->'$.after', JSON_QUOTE(tag.id)))
    WHEN event.type = 'task.chain_round_started' THEN event.payload->>'$.round'
    WHEN event.type = 'attachment.created' THEN event.payload->>'$.after.fileName'
    WHEN event.type <> 'task.updated' THEN NULL
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.after.title') THEN event.payload->>'$.after.title'
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.after.projectId')
      THEN COALESCE(after_project.name, '(nenhum)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.after.typeId')
      THEN COALESCE(after_type.name, '(nenhum)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.after.desiredStartAt')
      THEN COALESCE(DATE_FORMAT(COALESCE(
    (SELECT CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.after.desiredStartAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)) + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.after.desiredStartAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)) AND zone.ends_at > CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.after.desiredStartAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3))),
    CONVERT_TZ(CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.after.desiredStartAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)), '+00:00', company.time_zone)), '%d/%m/%Y %H:%i'), '(sem data)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.after.desiredDueAt')
      THEN COALESCE(DATE_FORMAT(COALESCE(
    (SELECT CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.after.desiredDueAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)) + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.after.desiredDueAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)) AND zone.ends_at > CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.after.desiredDueAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3))),
    CONVERT_TZ(CAST(REPLACE(REPLACE(NULLIF(event.payload->>'$.after.desiredDueAt', 'null'), 'T', ' '), 'Z', '') AS DATETIME(3)), '+00:00', company.time_zone)), '%d/%m/%Y %H:%i'), '(sem data)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.after.isUrgent')
      THEN CASE WHEN event.payload->>'$.after.isUrgent' = 'true' THEN 'Sim' ELSE 'Não' END
    -- An estimate as hours and minutes (1h30), the way the task screen shows it.
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.after.estimateMinutes')
      THEN COALESCE(CONCAT(
        FLOOR(NULLIF(event.payload->>'$.after.estimateMinutes', 'null') / 60), 'h',
        LPAD(MOD(NULLIF(event.payload->>'$.after.estimateMinutes', 'null'), 60), 2, '0')),
        '(sem estimativa)')
    WHEN JSON_CONTAINS_PATH(event.payload, 'one', '$.after.isOngoing')
      THEN CASE WHEN event.payload->>'$.after.isOngoing' = 'true' THEN 'Sim' ELSE 'Não' END
  END AS to_value,
  company.name AS company_name,
  event.type AS event_type,
  event.seq AS event_sequence,
  event.id AS event_id,
  event.event_task_id AS task_id,
  event.actor_id AS actor_id,
  company.id AS company_id
FROM (
  -- Only the events about tasks: the task's own, and those of its comments and files, which
  -- name their task in `taskId` (in `after.taskId` when created or imported).
  SELECT
    events.*,
    CASE WHEN events.entity_type IN ('task', 'followup') THEN events.entity_id
      ELSE COALESCE(events.payload->>'$.taskId', events.payload->>'$.after.taskId')
    END AS event_task_id
  FROM events
  WHERE events.entity_type IN ('task', 'followup', 'comment', 'attachment')
) AS event
LEFT JOIN tasks AS task ON task.id = event.event_task_id AND task.company_id = event.company_id
-- The task's deletion (at most one), its first `task.created` or `task.imported`, and the last
-- event that gave it a title.
LEFT JOIN events AS deletion ON deletion.id = (
  SELECT deleted.id FROM events AS deleted
  WHERE deleted.entity_id = event.event_task_id AND deleted.type = 'task.deleted'
  ORDER BY deleted.seq DESC LIMIT 1)
LEFT JOIN events AS creation ON creation.id = (
  SELECT created.id FROM events AS created
  WHERE created.entity_id = event.event_task_id AND created.type IN ('task.created', 'task.imported')
  ORDER BY created.seq LIMIT 1)
LEFT JOIN events AS last_title ON last_title.id = (
  SELECT titled.id FROM events AS titled
  WHERE titled.entity_id = event.event_task_id
    AND titled.type IN ('task.created', 'task.imported', 'task.updated')
    AND JSON_CONTAINS_PATH(titled.payload, 'one', '$.after.title')
  ORDER BY titled.seq DESC LIMIT 1)
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = event.company_id
LEFT JOIN users AS actor_person ON event.actor_type = 'user' AND actor_person.id = event.actor_id
LEFT JOIN api_tokens AS actor_token ON event.actor_type = 'service' AND actor_token.id = event.actor_id
LEFT JOIN board_stages AS created_stage ON created_stage.id = event.payload->>'$.after.stageId'
LEFT JOIN board_stages AS from_stage ON from_stage.id = event.payload->>'$.fromStageId'
LEFT JOIN board_stages AS to_stage ON to_stage.id = event.payload->>'$.toStageId'
LEFT JOIN boards AS from_board ON from_board.id = event.payload->>'$.fromBoardId'
LEFT JOIN boards AS to_board ON to_board.id = event.payload->>'$.toBoardId'
LEFT JOIN users AS person ON person.id = event.payload->>'$.userId'
LEFT JOIN tasks AS main_task ON main_task.id = event.payload->>'$.mainTaskId'
LEFT JOIN projects AS before_project ON before_project.id = event.payload->>'$.before.projectId'
LEFT JOIN projects AS after_project ON after_project.id = event.payload->>'$.after.projectId'
LEFT JOIN task_types AS before_type ON before_type.id = event.payload->>'$.before.typeId'
LEFT JOIN task_types AS after_type ON after_type.id = event.payload->>'$.after.typeId';
--> statement-breakpoint
-- Configurações › Equipes › Bloquear: a locked team's boards take nothing new (no task, no
-- column), and no new board joins the team. Every team starts unlocked.
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND COLUMN_NAME = 'is_locked'), 'ALTER TABLE `teams` ADD `is_locked` boolean DEFAULT false NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;
--> statement-breakpoint
-- report_teams says which teams are locked ("Sim" / "Não"), next to is_archived.
CREATE OR REPLACE VIEW `report_teams` AS
SELECT
  team.name AS team,
  CASE WHEN team.is_archived THEN 'Sim' ELSE 'Não' END AS is_archived,
  CASE WHEN team.is_locked THEN 'Sim' ELSE 'Não' END AS is_locked,
  (SELECT GROUP_CONCAT(person.name ORDER BY person.name SEPARATOR ', ')
     FROM team_members AS membership JOIN users AS person ON person.id = membership.user_id
     WHERE membership.team_id = team.id) AS members,
  (SELECT GROUP_CONCAT(person.name ORDER BY person.name SEPARATOR ', ')
     FROM team_members AS membership JOIN users AS person ON person.id = membership.user_id
     WHERE membership.team_id = team.id AND membership.is_manager) AS managers,
  (SELECT COUNT(*) FROM team_members AS membership WHERE membership.team_id = team.id) AS member_count,
  (SELECT COUNT(*) FROM boards AS board WHERE board.team_id = team.id) AS board_count,
  COALESCE(
    (SELECT team.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= team.created_at AND zone.ends_at > team.created_at),
    CONVERT_TZ(team.created_at, '+00:00', company.time_zone)) AS created_at,
  company.name AS company_name,
  team.id AS team_id,
  company.id AS company_id
FROM teams AS team
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = team.company_id;
