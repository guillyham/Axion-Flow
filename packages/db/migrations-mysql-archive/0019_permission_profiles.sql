-- Permission profiles (spec §23): what a person may *do* becomes a named set of switches, the
-- profile, bound to them through `users.profile_id`. Every company gets the four built-in profiles
-- and every person the built-in profile of their role, whose grants reproduce what that role could
-- do before, so nobody gains or loses anything here (plan 2026-11-28-permission-profiles.md).
--
-- Safe to run again, like 0017 and 0018: MySQL commits each DDL statement on its own, so every step either
-- can run twice (CREATE ... IF NOT EXISTS, INSERTs that skip what is there, UPDATEs that find
-- nothing the second time) or runs only while information_schema says it has not happened yet.
--
-- The steps, in order:
-- 1. `permission_profiles` and `permission_profile_grants`.
-- 2. The built-in profiles of every company: Administrador (P.O.), Gestor, Membro, Convidado.
--    Ids are made here, 26 characters of the same alphabet as the app's ULIDs, from UUID().
-- 3. The default grants of Gestor and Membro (Administrador has every permission without rows;
--    Convidado none). Same lists as DEFAULT_GRANTS in packages/shared/src/permissions.ts.
-- 4. `users.profile_id`: added empty, filled with the built-in profile of each person's role,
--    then made NOT NULL with its foreign key.
-- 5. Every view that reads `users` is created again from its latest definition (0018_usernames):
--    the ALTER on `users` leaves MySQL's stored column details of those views stale (0017 step 8,
--    0018). `report_people` gains `profile` after `role`.
-- 6. `report_permission_profiles` is new.
CREATE TABLE IF NOT EXISTS `permission_profiles` (
	`id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` varchar(500) NOT NULL DEFAULT '',
	`built_in_role` enum('admin','manager','member','guest'),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `permission_profiles_id` PRIMARY KEY(`id`),
	CONSTRAINT `permission_profiles_company_name_unique` UNIQUE(`company_id`,`name`),
	CONSTRAINT `permission_profiles_company_built_in_role_unique` UNIQUE(`company_id`,`built_in_role`),
	CONSTRAINT `permission_profiles_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `permission_profile_grants` (
	`profile_id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`permission_key` varchar(64) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `permission_profile_grants_profile_id_permission_key_pk` PRIMARY KEY(`profile_id`,`permission_key`),
	CONSTRAINT `permission_profile_grants_profile_id_permission_profiles_id_fk` FOREIGN KEY (`profile_id`) REFERENCES `permission_profiles`(`id`) ON DELETE cascade ON UPDATE no action,
	CONSTRAINT `permission_profile_grants_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
-- 2. The built-in profiles. Names and descriptions as BUILT_IN_PROFILES in @rr/shared.
INSERT INTO `permission_profiles` (`id`, `company_id`, `name`, `description`, `built_in_role`, `created_at`, `updated_at`)
SELECT CONCAT('01', UPPER(LEFT(REPLACE(UUID(), '-', ''), 24))), company.id, built_in.name, built_in.description, built_in.role, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)
FROM `companies` AS company
CROSS JOIN (
  SELECT 'admin' AS role, 'Administrador (P.O.)' AS name, 'Tem todas as permissões, sempre. Não pode ser editado nem excluído.' AS description
  UNION ALL SELECT 'manager', 'Gestor', 'Organiza equipes, clientes, projetos e quadros.'
  UNION ALL SELECT 'member', 'Membro', 'Cria e trabalha nas tarefas dos quadros que vê.'
  UNION ALL SELECT 'guest', 'Convidado', 'Só acompanha: vê, mas não altera.'
) AS built_in
WHERE NOT EXISTS (
  SELECT 1 FROM `permission_profiles` AS existing
  WHERE existing.company_id = company.id AND existing.built_in_role = built_in.role
);
--> statement-breakpoint
-- 3. The default grants.
INSERT IGNORE INTO `permission_profile_grants` (`profile_id`, `company_id`, `permission_key`, `created_at`)
SELECT profile.id, profile.company_id, grant_row.permission_key, UTC_TIMESTAMP(3)
FROM `permission_profiles` AS profile
JOIN (
  SELECT 'manager' AS role, 'boards.create' AS permission_key
  UNION ALL SELECT 'manager', 'tasks.create'
  UNION ALL SELECT 'manager', 'tasks.work_on_own'
  UNION ALL SELECT 'manager', 'tasks.edit_others'
  UNION ALL SELECT 'manager', 'tasks.delete'
  UNION ALL SELECT 'manager', 'tasks.reopen'
  UNION ALL SELECT 'manager', 'tasks.move_outside_membership'
  UNION ALL SELECT 'manager', 'time.adjust_own'
  UNION ALL SELECT 'manager', 'time.justify_days'
  UNION ALL SELECT 'manager', 'time.see_others'
  UNION ALL SELECT 'manager', 'lists.teams'
  UNION ALL SELECT 'manager', 'lists.clients_and_projects'
  UNION ALL SELECT 'manager', 'reports.company'
  UNION ALL SELECT 'member', 'tasks.create'
  UNION ALL SELECT 'member', 'tasks.work_on_own'
  UNION ALL SELECT 'member', 'tasks.edit_others'
  UNION ALL SELECT 'member', 'tasks.delete'
  UNION ALL SELECT 'member', 'tasks.reopen'
  UNION ALL SELECT 'member', 'tasks.move_outside_membership'
  UNION ALL SELECT 'member', 'time.adjust_own'
  UNION ALL SELECT 'member', 'time.justify_days'
) AS grant_row ON grant_row.role = profile.built_in_role;
--> statement-breakpoint
-- 4. `users.profile_id`.
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'profile_id'), 'ALTER TABLE `users` ADD `profile_id` char(26)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
UPDATE `users` AS person
JOIN `permission_profiles` AS profile ON profile.company_id = person.company_id AND profile.built_in_role = person.role
SET person.profile_id = profile.id
WHERE person.profile_id IS NULL;
--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND CONSTRAINT_NAME = 'users_profile_id_permission_profiles_id_fk'), 'ALTER TABLE `users` MODIFY `profile_id` char(26) NOT NULL, ADD CONSTRAINT `users_profile_id_permission_profiles_id_fk` FOREIGN KEY (`profile_id`) REFERENCES `permission_profiles`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- 5. The readable layer. Every view that reads `users`, as 0018_usernames made it; only
--    `report_people` changes, with the person's `profile` after `role`.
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
  CASE WHEN stage.time_behaviour = 'done' THEN COALESCE(
    (SELECT task.last_moved_into_stage_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.last_moved_into_stage_at AND zone.ends_at > task.last_moved_into_stage_at),
    CONVERT_TZ(task.last_moved_into_stage_at, '+00:00', company.time_zone)) END AS delivered_at,
  -- The description as plain text (see the top of this file), each call's arguments on the line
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
    tasks.main_task_id, tasks.created_from_task_number,
    (SELECT MAX(moved.occurred_at) FROM events AS moved
       WHERE moved.entity_id = tasks.id AND moved.type = 'task.moved'
         AND moved.payload->>'$.toStageId' = tasks.stage_id
         AND moved.payload->>'$.fromStageId' <> tasks.stage_id) AS last_moved_into_stage_at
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
CREATE OR REPLACE VIEW `report_task_assignees` AS
SELECT
  task.number AS task_number,
  task.title AS task_title,
  person.name AS person,
  person.username AS person_username,
  person.email AS person_email,
  assignee.position + 1 AS assignee_order,
  board.name AS board,
  stage.name AS stage,
  CASE WHEN stage.is_aborted THEN 'Abortada' ELSE CASE stage.time_behaviour WHEN 'not_counting' THEN 'Sem cronômetro' WHEN 'counting' THEN 'Cronômetro ligado' WHEN 'paused' THEN 'Cronômetro pausado' WHEN 'done' THEN 'Entregue' END END AS stage_kind,
  CASE WHEN stage.time_behaviour = 'done' THEN 'Sim' ELSE 'Não' END AS is_delivered,
  project.name AS project,
  client.name AS client,
  task_type.name AS task_type,
  COALESCE(
    (SELECT task.desired_due_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.desired_due_at AND zone.ends_at > task.desired_due_at),
    CONVERT_TZ(task.desired_due_at, '+00:00', company.time_zone)) AS desired_due_at,
  COALESCE(
    (SELECT assignee.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= assignee.created_at AND zone.ends_at > assignee.created_at),
    CONVERT_TZ(assignee.created_at, '+00:00', company.time_zone)) AS assigned_at,
  company.name AS company_name,
  task.id AS task_id,
  person.id AS user_id,
  board.id AS board_id,
  stage.id AS stage_id,
  project.id AS project_id,
  client.id AS client_id,
  company.id AS company_id
FROM task_assignees AS assignee
JOIN tasks AS task ON task.id = assignee.task_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = task.company_id
JOIN users AS person ON person.id = assignee.user_id
JOIN boards AS board ON board.id = task.board_id
JOIN board_stages AS stage ON stage.id = task.stage_id
LEFT JOIN projects AS project ON project.id = task.project_id
LEFT JOIN clients AS client ON client.id = project.client_id
LEFT JOIN task_types AS task_type ON task_type.id = task.type_id;--> statement-breakpoint
CREATE OR REPLACE VIEW `report_comments` AS
SELECT
  task.number AS task_number,
  task.title AS task_title,
  author.name AS author,
  COALESCE(
    (SELECT task_comment.created_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task_comment.created_at AND zone.ends_at > task_comment.created_at),
    CONVERT_TZ(task_comment.created_at, '+00:00', company.time_zone)) AS written_at,
  COALESCE(
    (SELECT task_comment.edited_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task_comment.edited_at AND zone.ends_at > task_comment.edited_at),
    CONVERT_TZ(task_comment.edited_at, '+00:00', company.time_zone)) AS edited_at,
  task_comment.body AS comment_text,
  CASE WHEN task_comment.copy_of_comment_id IS NOT NULL THEN 'Sim' ELSE 'Não' END AS is_copy,
  company.name AS company_name,
  task_comment.id AS comment_id,
  task.id AS task_id,
  author.id AS author_id,
  company.id AS company_id
FROM task_comments AS task_comment
JOIN tasks AS task ON task.id = task_comment.task_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = task_comment.company_id
JOIN users AS author ON author.id = task_comment.author_id;--> statement-breakpoint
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
      IF(JSON_CONTAINS_PATH(event.payload, 'one', '$.after.isUrgent'), 'urgência', NULL)))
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
  -- task.updated: the value of the first changed field among title, project, type, dates, urgency.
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
LEFT JOIN task_types AS after_type ON after_type.id = event.payload->>'$.after.typeId';--> statement-breakpoint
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
  (SELECT GROUP_CONCAT(team.name ORDER BY team.name SEPARATOR ', ')
     FROM team_members AS membership JOIN teams AS team ON team.id = membership.team_id
     WHERE membership.user_id = person.id) AS teams,
  (SELECT COUNT(*) FROM task_assignees AS assignee
     JOIN tasks AS task ON task.id = assignee.task_id
     JOIN board_stages AS stage ON stage.id = task.stage_id
     WHERE assignee.user_id = person.id AND stage.time_behaviour <> 'done') AS open_task_count,
  person.locale AS language,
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
CREATE OR REPLACE VIEW `report_teams` AS
SELECT
  team.name AS team,
  CASE WHEN team.is_archived THEN 'Sim' ELSE 'Não' END AS is_archived,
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
      FROM companies) AS company ON company.id = team.company_id;--> statement-breakpoint
-- 6. One row per profile: who has it and which switches are on.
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
  (SELECT COUNT(*) FROM users AS person WHERE person.profile_id = profile.id) AS people_count,
  (SELECT GROUP_CONCAT(person.name ORDER BY person.name SEPARATOR ', ')
     FROM users AS person WHERE person.profile_id = profile.id) AS people,
  CASE
    WHEN profile.built_in_role = 'admin' THEN 'Todas'
    ELSE (SELECT GROUP_CONCAT(grant_row.permission_key ORDER BY grant_row.permission_key SEPARATOR ', ')
            FROM permission_profile_grants AS grant_row WHERE grant_row.profile_id = profile.id)
  END AS permissions,
  company.name AS company_name,
  profile.id AS profile_id,
  company.id AS company_id
FROM permission_profiles AS profile
JOIN companies AS company ON company.id = profile.company_id;
