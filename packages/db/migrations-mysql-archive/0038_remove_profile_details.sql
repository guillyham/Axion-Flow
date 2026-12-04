-- Meu perfil without Cargo, Telefone, Data de nascimento and Na empresa desde (user request
-- 2026-11-29, after trying the dialog: "all these are useless"). `users` loses `job_title`,
-- `phone_number`, `birth_date` and `works_here_since`, which 0037 added the same day. Meu perfil
-- keeps the photo, name, e-mail, language, password and Fuso horário (`time_zone`).
--
-- 1. The four columns go. Old `user.updated` events may still name them: events are permanent
--    history and stay as they are (packages/shared/src/events.ts still reads those keys).
-- 2. `report_people` without `job_title`, `works_here_since` and `birthday`; the rest as 0037
--    wrote it.
-- 3. `report_task_reopenings` and `report_task_history` again, unchanged (as 0036 wrote them): an
--    ALTER on `users` leaves MySQL's stored column details of those views stale (`reopened_by`
--    and `done_by` read as NOT NULL; see 0017 step 8). 0037 altered `users` without this, so this
--    also repairs databases that ran 0037.
--
-- Safe to run again, like 0037: each column is dropped only while information_schema says it is
-- still there (prepared from a string, else `DO 0`); the views are created or replaced.
-- 1. The four columns.
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'job_title'), 'ALTER TABLE `users` DROP COLUMN `job_title`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'phone_number'), 'ALTER TABLE `users` DROP COLUMN `phone_number`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'birth_date'), 'ALTER TABLE `users` DROP COLUMN `birth_date`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'works_here_since'), 'ALTER TABLE `users` DROP COLUMN `works_here_since`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- 2. report_people: one row per person, with the profile fields people would count or list.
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
         THEN TIMESTAMPDIFF(SECOND, entry.started_at, UTC_TIMESTAMP(3))
         ELSE entry.duration_seconds END), 0) / 3600 AS DECIMAL(10, 2))
     FROM time_entries AS entry WHERE entry.user_id = person.id) AS worked_hours,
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
      FROM companies) AS company ON company.id = person.company_id;--> statement-breakpoint
-- 3. `report_task_reopenings` and `report_task_history`, as 0036 wrote them.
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
