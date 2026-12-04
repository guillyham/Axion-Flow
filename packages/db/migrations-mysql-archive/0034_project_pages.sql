-- The project pages (Empresa › Projetos): what Runrun.it shows of a project and we did not keep.
-- 1. `projects` gains `closed_at` ("Data de entrega"), `description`, `starts_on` ("Data de
--    início"), `desired_due_on` ("Data de entrega desejada") and `is_visible_to_everyone`
--    (Runrun.it's "Visível para todos" / "Apenas usuários selecionados"). The importer fills them;
--    a closed project without a date gets its last change as its closing time.
-- 2. `clients` gains `code` (Runrun.it's "Código", its `custom_field`). Indexes for the Empresa
--    lists over ~58k tasks: `time_entries` by day worked ("Atividade", the last 7 days) and by
--    task with its duration (hours worked from the index alone), and `tasks` by every column the
--    lists filter, sort and add up by, so they read no task row.
-- 3. `report_projects` gains those, and what the lists count: tasks by state (not assigned, in a
--    queue, in progress, delivered) and their share, the estimate, the hours worked (a running
--    timer counted up to now), the hours left and in all, and the days late. `report_clients` is
--    new: the same totals per client.
-- 4. `report_task_history` again, unchanged, to refresh MySQL's stored details of its columns.
--
-- Safe to run again, like 0017: each column is added only while information_schema says it is not
-- there yet (prepared from a string, else `DO 0`); the view is CREATE OR REPLACE.
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'closed_at'), 'ALTER TABLE `projects` ADD `closed_at` datetime(3)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'description'), 'ALTER TABLE `projects` ADD `description` mediumtext', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'starts_on'), 'ALTER TABLE `projects` ADD `starts_on` date', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'desired_due_on'), 'ALTER TABLE `projects` ADD `desired_due_on` date', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'is_visible_to_everyone'), 'ALTER TABLE `projects` ADD `is_visible_to_everyone` boolean DEFAULT true NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
UPDATE `projects` SET `closed_at` = `updated_at` WHERE `is_closed` AND `closed_at` IS NULL;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'code'), 'ALTER TABLE `clients` ADD `code` varchar(100)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'time_entries' AND INDEX_NAME = 'time_entries_worked_on_idx'), 'CREATE INDEX `time_entries_worked_on_idx` ON `time_entries` (`worked_on`,`task_id`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'time_entries' AND INDEX_NAME = 'time_entries_task_duration_idx'), 'CREATE INDEX `time_entries_task_duration_idx` ON `time_entries` (`task_id`,`duration_seconds`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND INDEX_NAME = 'tasks_company_lists_idx'), 'CREATE INDEX `tasks_company_lists_idx` ON `tasks` (`company_id`,`board_id`,`stage_id`,`project_id`,`main_task_id`,`number`,`is_urgent`,`estimate_minutes`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- 3. The views. Times in the company's time zone, as every report view (0015).
CREATE OR REPLACE VIEW `report_projects` AS
SELECT
  project.name AS project,
  client.name AS client,
  CASE WHEN project.is_closed THEN 'Sim' ELSE 'Não' END AS is_closed,
  CASE WHEN client.is_active THEN 'Sim' ELSE 'Não' END AS is_client_active,
  CASE WHEN project.is_visible_to_everyone THEN 'Visível para todos'
       ELSE 'Apenas pessoas selecionadas' END AS visibility,
  project.starts_on AS starts_on,
  project.desired_due_on AS desired_due_on,
  COALESCE(
    (SELECT project.closed_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= project.closed_at AND zone.ends_at > project.closed_at),
    CONVERT_TZ(project.closed_at, '+00:00', company.time_zone)) AS closed_at,
  -- Days past the desired delivery of an open project, in the company's calendar; empty when not late.
  CASE WHEN NOT project.is_closed AND project.desired_due_on < company_today.day
    THEN DATEDIFF(company_today.day, project.desired_due_on)
  END AS days_late,
  totals.task_count AS task_count,
  totals.task_count - totals.delivered_task_count AS open_task_count,
  totals.not_assigned_task_count AS not_assigned_task_count,
  totals.queued_task_count AS queued_task_count,
  totals.working_task_count AS working_task_count,
  totals.delivered_task_count AS delivered_task_count,
  -- Delivered tasks out of all of them, in percent; empty when there are no tasks.
  CAST(totals.delivered_task_count * 100 / NULLIF(totals.task_count, 0) AS DECIMAL(6, 1)) AS delivered_task_percent,
  -- The tasks' own estimates added up (tasks without one add nothing).
  CAST(totals.estimate_minutes / 60 AS DECIMAL(10, 2)) AS estimate_hours,
  -- Everyone's time on the tasks; a timer still running counts up to now.
  CAST(totals.worked_seconds / 3600 AS DECIMAL(10, 2)) AS worked_hours,
  -- Hours worked out of the estimate, in percent (over 100 when it ran over); empty without one.
  CAST(totals.worked_seconds / 60 * 100 / NULLIF(totals.estimate_minutes, 0) AS DECIMAL(8, 1)) AS worked_hours_percent,
  -- What is left of the open tasks' estimates, and that plus the hours worked (Runrun.it's
  -- "Horas restantes" and "Horas totais"); "Horas %" is the hours worked out of the total.
  CAST(totals.remaining_seconds / 3600 AS DECIMAL(10, 2)) AS remaining_hours,
  CAST((totals.worked_seconds + totals.remaining_seconds) / 3600 AS DECIMAL(10, 2)) AS total_hours,
  CASE WHEN totals.estimated_task_count > 0 THEN
    CAST(totals.worked_seconds * 100 / NULLIF(totals.worked_seconds + totals.remaining_seconds, 0) AS DECIMAL(6, 1))
  END AS hours_percent,
  COALESCE(
    (SELECT project.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= project.created_at AND zone.ends_at > project.created_at),
    CONVERT_TZ(project.created_at, '+00:00', company.time_zone)) AS created_at,
  company.name AS company_name,
  project.id AS project_id,
  client.id AS client_id,
  company.id AS company_id
FROM projects AS project
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = project.company_id
JOIN clients AS client ON client.id = project.client_id
JOIN LATERAL (
  SELECT DATE(COALESCE(
    (SELECT UTC_TIMESTAMP(3) + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= UTC_TIMESTAMP(3) AND zone.ends_at > UTC_TIMESTAMP(3)),
    CONVERT_TZ(UTC_TIMESTAMP(3), '+00:00', company.time_zone))) AS day
) AS company_today ON TRUE
JOIN LATERAL (
  SELECT
    COUNT(*) AS task_count,
    COUNT(CASE WHEN work.is_done THEN 1 END) AS delivered_task_count,
    COUNT(CASE WHEN NOT work.is_done AND NOT work.has_assignee THEN 1 END) AS not_assigned_task_count,
    COUNT(CASE WHEN NOT work.is_done AND work.has_assignee AND work.time_behaviour <> 'counting' THEN 1 END) AS queued_task_count,
    COUNT(CASE WHEN NOT work.is_done AND work.has_assignee AND work.time_behaviour = 'counting' THEN 1 END) AS working_task_count,
    COALESCE(SUM(work.estimate_minutes), 0) AS estimate_minutes,
    COUNT(work.estimate_minutes) AS estimated_task_count,
    COALESCE(SUM(work.worked_seconds), 0) AS worked_seconds,
    -- What is left of each open task's estimate (nothing once it ran over).
    COALESCE(SUM(CASE WHEN NOT work.is_done
      THEN GREATEST(work.estimate_minutes * 60 - work.worked_seconds, 0) END), 0) AS remaining_seconds
  FROM (
    SELECT
      task.estimate_minutes,
      stage.time_behaviour,
      stage.time_behaviour = 'done' AS is_done,
      EXISTS (SELECT 1 FROM task_assignees AS assignee WHERE assignee.task_id = task.id) AS has_assignee,
      COALESCE((SELECT SUM(CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL
                  THEN TIMESTAMPDIFF(SECOND, entry.started_at, UTC_TIMESTAMP(3))
                  ELSE entry.duration_seconds END)
           FROM time_entries AS entry WHERE entry.task_id = task.id), 0) AS worked_seconds
    FROM tasks AS task JOIN board_stages AS stage ON stage.id = task.stage_id
    JOIN projects AS task_project ON task_project.id = task.project_id
    WHERE task.project_id = project.id
  ) AS work
) AS totals ON TRUE;--> statement-breakpoint
CREATE OR REPLACE VIEW `report_clients` AS
SELECT
  client.name AS client,
  client.code AS code,
  CASE WHEN client.is_active THEN 'Sim' ELSE 'Não' END AS is_active,
  (SELECT COUNT(*) FROM projects AS project WHERE project.client_id = client.id) AS project_count,
  (SELECT COUNT(*) FROM projects AS project
     WHERE project.client_id = client.id AND NOT project.is_closed) AS open_project_count,
  totals.task_count AS task_count,
  totals.task_count - totals.delivered_task_count AS open_task_count,
  totals.not_assigned_task_count AS not_assigned_task_count,
  totals.queued_task_count AS queued_task_count,
  totals.working_task_count AS working_task_count,
  totals.delivered_task_count AS delivered_task_count,
  -- Delivered tasks out of all of them, in percent; empty when there are no tasks.
  CAST(totals.delivered_task_count * 100 / NULLIF(totals.task_count, 0) AS DECIMAL(6, 1)) AS delivered_task_percent,
  -- The tasks' own estimates added up (tasks without one add nothing).
  CAST(totals.estimate_minutes / 60 AS DECIMAL(10, 2)) AS estimate_hours,
  -- Everyone's time on the tasks; a timer still running counts up to now.
  CAST(totals.worked_seconds / 3600 AS DECIMAL(10, 2)) AS worked_hours,
  -- Hours worked out of the estimate, in percent (over 100 when it ran over); empty without one.
  CAST(totals.worked_seconds / 60 * 100 / NULLIF(totals.estimate_minutes, 0) AS DECIMAL(8, 1)) AS worked_hours_percent,
  -- What is left of the open tasks' estimates, and that plus the hours worked (Runrun.it's
  -- "Horas restantes" and "Horas totais"); "Horas %" is the hours worked out of the total.
  CAST(totals.remaining_seconds / 3600 AS DECIMAL(10, 2)) AS remaining_hours,
  CAST((totals.worked_seconds + totals.remaining_seconds) / 3600 AS DECIMAL(10, 2)) AS total_hours,
  CASE WHEN totals.estimated_task_count > 0 THEN
    CAST(totals.worked_seconds * 100 / NULLIF(totals.worked_seconds + totals.remaining_seconds, 0) AS DECIMAL(6, 1))
  END AS hours_percent,
  COALESCE(
    (SELECT client.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= client.created_at AND zone.ends_at > client.created_at),
    CONVERT_TZ(client.created_at, '+00:00', company.time_zone)) AS created_at,
  company.name AS company_name,
  client.id AS client_id,
  company.id AS company_id
FROM clients AS client
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = client.company_id
JOIN LATERAL (
  SELECT
    COUNT(*) AS task_count,
    COUNT(CASE WHEN work.is_done THEN 1 END) AS delivered_task_count,
    COUNT(CASE WHEN NOT work.is_done AND NOT work.has_assignee THEN 1 END) AS not_assigned_task_count,
    COUNT(CASE WHEN NOT work.is_done AND work.has_assignee AND work.time_behaviour <> 'counting' THEN 1 END) AS queued_task_count,
    COUNT(CASE WHEN NOT work.is_done AND work.has_assignee AND work.time_behaviour = 'counting' THEN 1 END) AS working_task_count,
    COALESCE(SUM(work.estimate_minutes), 0) AS estimate_minutes,
    COUNT(work.estimate_minutes) AS estimated_task_count,
    COALESCE(SUM(work.worked_seconds), 0) AS worked_seconds,
    -- What is left of each open task's estimate (nothing once it ran over).
    COALESCE(SUM(CASE WHEN NOT work.is_done
      THEN GREATEST(work.estimate_minutes * 60 - work.worked_seconds, 0) END), 0) AS remaining_seconds
  FROM (
    SELECT
      task.estimate_minutes,
      stage.time_behaviour,
      stage.time_behaviour = 'done' AS is_done,
      EXISTS (SELECT 1 FROM task_assignees AS assignee WHERE assignee.task_id = task.id) AS has_assignee,
      COALESCE((SELECT SUM(CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL
                  THEN TIMESTAMPDIFF(SECOND, entry.started_at, UTC_TIMESTAMP(3))
                  ELSE entry.duration_seconds END)
           FROM time_entries AS entry WHERE entry.task_id = task.id), 0) AS worked_seconds
    FROM tasks AS task JOIN board_stages AS stage ON stage.id = task.stage_id
    JOIN projects AS task_project ON task_project.id = task.project_id
    WHERE task_project.client_id = client.id
  ) AS work
) AS totals ON TRUE;--> statement-breakpoint
-- 4. `report_task_history` again, unchanged (as 0029 wrote it): altering `projects` and `tasks`
--    leaves MySQL's stored column details of that view stale (see 0017 step 8); creating it again
--    refreshes them.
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
