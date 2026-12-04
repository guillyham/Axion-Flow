-- Sprint charts on real dates (Gráficos do sprint, spec §16):
-- 1. `boards.sprint_starts_on` / `sprint_ends_on`: the sprint's first and last day, in the
--    company's time zone, set in Quadros › ⋯ › Datas do sprint. Empty until someone sets them;
--    Runrun.it has no sprint dates to import, so the charts infer the period until then.
-- 2. `tasks.runrunit_started_at` / `runrunit_closed_at`: Runrun.it's `start_date` and `close_date`
--    of an imported task. Its import events are dated when the import ran, so the charts read
--    the task's life from these. Filled by the importer's next run (from its cache); empty for
--    tasks made here.
-- 3. `report_boards` gains `sprint_starts_on` and `sprint_ends_on`; `report_tasks` gains
--    `runrunit_started_at`, and its `delivered_at` falls back to Runrun.it's close date for a task
--    that came in delivered (it was empty for those). The rest as 0029 / 0035 wrote them.
-- 4. `report_task_history` and `report_task_reopenings` again, unchanged (as 0035 wrote them):
--    altering `tasks` and `boards` leaves MySQL's stored column details of those views stale
--    (see 0017 step 8).
--
-- Safe to run again, like 0017: each column is added only while information_schema says it is
-- not there yet (prepared from a string, else `DO 0`); the views are created or replaced.
--
-- Stopwords off first, as in 0025: adding a column to `tasks` rebuilds it (no instant ADD on a
-- table with FULLTEXT indexes), and the rebuild builds the search's FULLTEXT indexes again with
-- this session's setting.
SET SESSION innodb_ft_enable_stopword = OFF;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'boards' AND COLUMN_NAME = 'sprint_starts_on'), 'ALTER TABLE `boards` ADD `sprint_starts_on` date', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'boards' AND COLUMN_NAME = 'sprint_ends_on'), 'ALTER TABLE `boards` ADD `sprint_ends_on` date', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND COLUMN_NAME = 'runrunit_started_at'), 'ALTER TABLE `tasks` ADD `runrunit_started_at` datetime(3), ADD `runrunit_closed_at` datetime(3)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND COLUMN_NAME = 'runrunit_closed_at'), 'ALTER TABLE `tasks` ADD `runrunit_closed_at` datetime(3)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- 3. The views. report_boards: the sprint's dates.
CREATE OR REPLACE VIEW `report_boards` AS
SELECT
  board.name AS board,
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
      FROM companies) AS company ON company.id = board.company_id;--> statement-breakpoint
-- report_tasks: Runrun.it's start, and its close date as the delivery of a task that came in delivered.
CREATE OR REPLACE VIEW `report_tasks` AS
SELECT
  task.number AS task_number,
  task.title AS title,
  board.name AS board,
  stage.name AS stage,
  CASE WHEN stage.is_aborted THEN 'Abortada' ELSE CASE stage.time_behaviour WHEN 'not_counting' THEN 'Sem cronômetro' WHEN 'counting' THEN 'Cronômetro ligado' WHEN 'paused' THEN 'Cronômetro pausado' WHEN 'done' THEN 'Entregue' END END AS stage_kind,
  project.name AS project,
  client.name AS client,
  task_type.name AS task_type,
  CASE WHEN task.is_urgent THEN 'Sim' ELSE 'Não' END AS is_urgent,
  CASE WHEN task.is_closed THEN 'Sim' ELSE 'Não' END AS is_closed,
  CASE WHEN stage.time_behaviour = 'done' THEN 'Sim' ELSE 'Não' END AS is_delivered,
  (SELECT GROUP_CONCAT(person.name ORDER BY assignee.position SEPARATOR ', ')
     FROM task_assignees AS assignee JOIN users AS person ON person.id = assignee.user_id
     WHERE assignee.task_id = task.id) AS assignees,
  creator.name AS created_by,
  (SELECT GROUP_CONCAT(tag.name ORDER BY tag.name SEPARATOR ', ')
     FROM task_tags AS task_tag JOIN tags AS tag ON tag.id = task_tag.tag_id
     WHERE task_tag.task_id = task.id) AS tags,
  COALESCE(
    (SELECT task.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.created_at AND zone.ends_at > task.created_at),
    CONVERT_TZ(task.created_at, '+00:00', company.time_zone)) AS created_at,
  COALESCE(
    (SELECT task.desired_start_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.desired_start_at AND zone.ends_at > task.desired_start_at),
    CONVERT_TZ(task.desired_start_at, '+00:00', company.time_zone)) AS desired_start_at,
  COALESCE(
    (SELECT task.desired_due_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.desired_due_at AND zone.ends_at > task.desired_due_at),
    CONVERT_TZ(task.desired_due_at, '+00:00', company.time_zone)) AS desired_due_at,
  -- Delivered: its last move into the done column here, else (an imported task that came in
  -- delivered) when Runrun.it closed it.
  CASE WHEN stage.time_behaviour = 'done' THEN COALESCE(
    (SELECT task.delivered_moment + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.delivered_moment AND zone.ends_at > task.delivered_moment),
    CONVERT_TZ(task.delivered_moment, '+00:00', company.time_zone)) END AS delivered_at,
  -- When work on an imported task first started in Runrun.it; empty for tasks made here.
  COALESCE(
    (SELECT task.runrunit_started_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.runrunit_started_at AND zone.ends_at > task.runrunit_started_at),
    CONVERT_TZ(task.runrunit_started_at, '+00:00', company.time_zone)) AS runrunit_started_at,
  -- The description as plain text (see the top of 0024_time_entries.sql), each call's arguments on the line
  -- that closes it, the first step (break tags) right under the column.
  REGEXP_REPLACE(
    REGEXP_REPLACE(
      REPLACE(
        REPLACE(
          REPLACE(
            REPLACE(
              REPLACE(
                REPLACE(
                  REPLACE(
                    REPLACE(
                      REGEXP_REPLACE(
                        REGEXP_REPLACE(
                          REGEXP_REPLACE(
                            REGEXP_REPLACE(
                              task.description
                            , '<br\\s*/?>', '\n', 1, 0, 'i')
                          , '<li[^>]*>', '\n- ', 1, 0, 'i')
                        , '</(p|div|ul|ol|h[1-6]|blockquote|pre|tr)>', '\n', 1, 0, 'i')
                      , '<[^>]*>', '')
                    , '&nbsp;', ' ')
                  , '&lt;', '<')
                , '&gt;', '>')
              , '&quot;', '"')
            , '&#39;', '''')
          , '&#x27;', '''')
        , '&apos;', '''')
      , '&amp;', '&')
    , '[ \t]*\n\\s*', '\n')
  , '^\\s+|\\s+$', '') AS description_text,
  (SELECT COUNT(*) FROM task_comments AS task_comment
     WHERE task_comment.task_id = task.id) AS comment_count,
  CAST(task_type.standard_effort_minutes / 60 AS DECIMAL(10, 2)) AS type_standard_effort_hours,
  -- The task's own estimate, in hours; empty when it has none (ongoing tasks never have one).
  CAST(task.estimate_minutes / 60 AS DECIMAL(10, 2)) AS estimate_hours,
  CASE WHEN task.is_ongoing THEN 'Sim' ELSE 'Não' END AS is_ongoing,
  -- Everyone's time on the task; a timer still running counts up to now.
  (SELECT CAST(COALESCE(SUM(CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL
         THEN TIMESTAMPDIFF(SECOND, entry.started_at, UTC_TIMESTAMP(3))
         ELSE entry.duration_seconds END), 0) / 3600 AS DECIMAL(10, 2))
     FROM time_entries AS entry WHERE entry.task_id = task.id) AS worked_hours,
  -- How many times it was reopened (moved out of a done stage), from the `task.reopened` events
  -- written since migration 0035; reopenings before that are not counted.
  (SELECT COUNT(*) FROM events AS reopening
     WHERE reopening.entity_id = task.id AND reopening.type = 'task.reopened') AS reopen_count,
  -- A follow-up names its chain's main task; a main task with a chain names itself.
  COALESCE(main_task.number,
    CASE WHEN EXISTS (SELECT 1 FROM task_followups AS chain_item WHERE chain_item.task_id = task.id)
      THEN task.number END) AS chain_main_task_number,
  COALESCE(followup.round,
    (SELECT MAX(chain_item.round) FROM task_followups AS chain_item WHERE chain_item.task_id = task.id))
    AS chain_round,
  -- "Criar a partir desta": the task this one was made from, kept when that task is deleted.
  task.created_from_task_number AS created_from_task_number,
  company.name AS company_name,
  task.id AS task_id,
  board.id AS board_id,
  stage.id AS stage_id,
  project.id AS project_id,
  client.id AS client_id,
  task_type.id AS task_type_id,
  task.created_by AS created_by_user_id,
  main_task.id AS chain_main_task_id,
  company.id AS company_id
FROM (
  -- Columns by name, not `tasks.*`: a view keeps the column list it was created with, and a
  -- column dropped later would break it.
  SELECT
    tasks.id, tasks.company_id, tasks.number, tasks.title, tasks.board_id, tasks.stage_id,
    tasks.project_id, tasks.type_id, tasks.is_urgent, tasks.is_closed, tasks.created_by,
    tasks.description, tasks.created_at, tasks.desired_start_at, tasks.desired_due_at,
    tasks.main_task_id, tasks.created_from_task_number, tasks.estimate_minutes, tasks.is_ongoing,
    tasks.runrunit_started_at,
    COALESCE(
      (SELECT MAX(moved.occurred_at) FROM events AS moved
         WHERE moved.entity_id = tasks.id AND moved.type = 'task.moved'
           AND moved.payload->>'$.toStageId' = tasks.stage_id
           AND moved.payload->>'$.fromStageId' <> tasks.stage_id),
      tasks.runrunit_closed_at) AS delivered_moment
  FROM tasks
) AS task
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = task.company_id
JOIN boards AS board ON board.id = task.board_id
JOIN board_stages AS stage ON stage.id = task.stage_id
LEFT JOIN projects AS project ON project.id = task.project_id
LEFT JOIN clients AS client ON client.id = project.client_id
LEFT JOIN task_types AS task_type ON task_type.id = task.type_id
LEFT JOIN users AS creator ON creator.id = task.created_by
LEFT JOIN tasks AS main_task ON main_task.id = task.main_task_id
LEFT JOIN task_followups AS followup ON followup.created_task_id = task.id;--> statement-breakpoint
-- 4. `report_task_reopenings` and `report_task_history`, as 0035 wrote them.
CREATE OR REPLACE VIEW `report_task_reopenings` AS
SELECT
  task.number AS task_number,
  task.title AS task_title,
  -- The board it was reopened on: the one of the stage it left.
  COALESCE(board.name, '(quadro removido)') AS board,
  project.name AS project,
  client.name AS client,
  CASE reopening.actor_type
    WHEN 'user' THEN COALESCE(person.name, '(pessoa removida)')
    WHEN 'service' THEN CONCAT('Token: ', COALESCE(token.name, reopening.actor_id))
    WHEN 'importer' THEN 'Importação do Runrun.it'
    WHEN 'rule' THEN 'Regra automática'
    WHEN 'system' THEN 'Sistema'
    ELSE reopening.actor_type
  END AS reopened_by,
  COALESCE(
    (SELECT reopening.occurred_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= reopening.occurred_at AND zone.ends_at > reopening.occurred_at),
    CONVERT_TZ(reopening.occurred_at, '+00:00', company.time_zone)) AS reopened_at,
  COALESCE(
    (SELECT reopening.finished_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= reopening.finished_at AND zone.ends_at > reopening.finished_at),
    CONVERT_TZ(reopening.finished_at, '+00:00', company.time_zone)) AS finished_at,
  -- From the moment it entered the done stage to its reopening, in hours (1.50 = 1h30).
  CAST(TIMESTAMPDIFF(SECOND, reopening.finished_at, reopening.occurred_at) / 3600 AS DECIMAL(10, 2))
    AS hours_from_finish_to_reopen,
  COALESCE(from_stage.name, '(etapa removida)') AS from_stage,
  CASE WHEN from_stage.is_aborted THEN 'Abortada' ELSE 'Entregue' END AS from_stage_kind,
  COALESCE(to_stage.name, '(etapa removida)') AS to_stage,
  CASE reopening.payload->>'$.reason'
      WHEN 'misclick' THEN 'Clique errado'
      WHEN 'fix_problem' THEN 'Corrigir um problema'
      WHEN 'change_requested' THEN 'Mudança pedida'
      WHEN 'other' THEN 'Outro'
    END AS reason,
  NULLIF(reopening.payload->>'$.note', 'null') AS reason_note,
  company.name AS company_name,
  task.id AS task_id,
  board.id AS board_id,
  project.id AS project_id,
  client.id AS client_id,
  CASE WHEN reopening.actor_type = 'user' THEN reopening.actor_id END AS reopened_by_user_id,
  reopening.id AS event_id,
  company.id AS company_id
FROM (
  SELECT
    events.id, events.company_id, events.entity_id, events.actor_type, events.actor_id,
    events.payload, events.occurred_at,
    CAST(REPLACE(REPLACE(events.payload->>'$.finishedAt', 'T', ' '), 'Z', '') AS DATETIME(3))
      AS finished_at
  FROM events
  WHERE events.type = 'task.reopened'
) AS reopening
JOIN tasks AS task ON task.id = reopening.entity_id AND task.company_id = reopening.company_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = reopening.company_id
LEFT JOIN board_stages AS from_stage ON from_stage.id = reopening.payload->>'$.fromStageId'
LEFT JOIN board_stages AS to_stage ON to_stage.id = reopening.payload->>'$.toStageId'
LEFT JOIN boards AS board ON board.id = from_stage.board_id
LEFT JOIN projects AS project ON project.id = task.project_id
LEFT JOIN clients AS client ON client.id = project.client_id
LEFT JOIN users AS person ON reopening.actor_type = 'user' AND person.id = reopening.actor_id
LEFT JOIN api_tokens AS token ON reopening.actor_type = 'service' AND token.id = reopening.actor_id;--> statement-breakpoint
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
    WHEN event.type = 'task.reopened' THEN 'Motivo da reabertura'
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
    -- Time (migrations 0024, 0028): work started and paused, and the time added or removed by
    -- hand. A switch since 0028 names the task played instead.
    WHEN event.type = 'time_entry.started' THEN 'Iniciou trabalho na tarefa'
    WHEN event.type = 'time_entry.stopped' AND event.payload->>'$.reason' = 'switched'
      AND JSON_CONTAINS_PATH(event.payload, 'one', '$.switchedToTaskNumber')
      THEN CONCAT('Pausou o trabalho na tarefa ao iniciar a #', event.payload->>'$.switchedToTaskNumber')
    WHEN event.type = 'time_entry.stopped' AND event.payload->>'$.reason' = 'switched'
      THEN 'Pausou o trabalho na tarefa ao iniciar outra tarefa'
    WHEN event.type = 'time_entry.stopped' AND event.payload->>'$.reason' = 'stage'
      THEN 'Pausou o trabalho na tarefa (a tarefa mudou de etapa)'
    WHEN event.type = 'time_entry.stopped' AND event.payload->>'$.reason' = 'unassigned'
      THEN 'Pausou o trabalho na tarefa (saiu dos alocados)'
    WHEN event.type = 'time_entry.stopped' THEN 'Pausou o trabalho na tarefa'
    WHEN event.type = 'time_entry.added' AND event.payload->>'$.after.source' = 'imported'
      THEN 'Importou tempo do Runrun.it'
    WHEN event.type = 'time_entry.added' AND CAST(event.payload->>'$.after.durationSeconds' AS SIGNED) < 0 THEN 'Removeu tempo'
    WHEN event.type = 'time_entry.added' THEN 'Adicionou tempo'
    WHEN event.type = 'time_entry.updated' THEN 'Alterou um ajuste de tempo'
    WHEN event.type = 'time_entry.deleted' THEN 'Apagou um ajuste de tempo'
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
    WHEN event.type IN ('time_entry.updated', 'time_entry.deleted')
      AND JSON_CONTAINS_PATH(event.payload, 'one', '$.before.durationSeconds')
      THEN CONCAT(IF(CAST(event.payload->>'$.before.durationSeconds' AS SIGNED) < 0, '-', ''), FLOOR(ABS(CAST(event.payload->>'$.before.durationSeconds' AS SIGNED)) / 3600), 'h',
        LPAD(FLOOR(MOD(ABS(CAST(event.payload->>'$.before.durationSeconds' AS SIGNED)), 3600) / 60), 2, '0'))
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
    -- The reason and the note, as "Corrigir um problema: o botão quebrou"; either may be missing.
    WHEN event.type = 'task.reopened' THEN NULLIF(CONCAT_WS(': ',
      CASE event.payload->>'$.reason'
      WHEN 'misclick' THEN 'Clique errado'
      WHEN 'fix_problem' THEN 'Corrigir um problema'
      WHEN 'change_requested' THEN 'Mudança pedida'
      WHEN 'other' THEN 'Outro'
    END,
      NULLIF(event.payload->>'$.note', 'null')), '')
    WHEN event.type = 'attachment.created' THEN event.payload->>'$.after.fileName'
    WHEN event.type = 'time_entry.stopped' THEN CONCAT(IF(TIMESTAMPDIFF(SECOND,
        CAST(REPLACE(REPLACE(event.payload->>'$.pieces[0].startedAt', 'T', ' '), 'Z', '') AS DATETIME(3)),
        CAST(REPLACE(REPLACE(event.payload->>'$.endedAt', 'T', ' '), 'Z', '') AS DATETIME(3))) < 0, '-', ''), FLOOR(ABS(TIMESTAMPDIFF(SECOND,
        CAST(REPLACE(REPLACE(event.payload->>'$.pieces[0].startedAt', 'T', ' '), 'Z', '') AS DATETIME(3)),
        CAST(REPLACE(REPLACE(event.payload->>'$.endedAt', 'T', ' '), 'Z', '') AS DATETIME(3)))) / 3600), 'h',
        LPAD(FLOOR(MOD(ABS(TIMESTAMPDIFF(SECOND,
        CAST(REPLACE(REPLACE(event.payload->>'$.pieces[0].startedAt', 'T', ' '), 'Z', '') AS DATETIME(3)),
        CAST(REPLACE(REPLACE(event.payload->>'$.endedAt', 'T', ' '), 'Z', '') AS DATETIME(3)))), 3600) / 60), 2, '0'))
    WHEN event.type IN ('time_entry.added', 'time_entry.updated')
      AND JSON_CONTAINS_PATH(event.payload, 'one', '$.after.durationSeconds')
      THEN CONCAT(IF(CAST(event.payload->>'$.after.durationSeconds' AS SIGNED) < 0, '-', ''), FLOOR(ABS(CAST(event.payload->>'$.after.durationSeconds' AS SIGNED)) / 3600), 'h',
        LPAD(FLOOR(MOD(ABS(CAST(event.payload->>'$.after.durationSeconds' AS SIGNED)), 3600) / 60), 2, '0'))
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
  -- Only the events about tasks: the task's own, and those of its comments, files and time,
  -- which name their task in `taskId` (in `after.taskId` when created, added or imported).
  SELECT
    events.*,
    CASE WHEN events.entity_type IN ('task', 'followup') THEN events.entity_id
      ELSE COALESCE(events.payload->>'$.taskId', events.payload->>'$.after.taskId')
    END AS event_task_id
  FROM events
  WHERE events.entity_type IN ('task', 'followup', 'comment', 'attachment', 'time_entry')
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
