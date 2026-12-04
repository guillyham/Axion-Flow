-- Usernames (decided 2026-11-28: there is no email login; people log in with username and
-- password). Every person gets a username, unique across all companies because the login form
-- asks for it alone; the email stays but becomes optional.
--
-- Existing people get, in creation order (the older person keeps a username both would get):
-- * Imported from Runrun.it and without a password: the importer's rule (`usernamesFromName` of
--   `@rr/shared`): the first name without accents (`Aércio Silva` → `aercio`); taken, the first
--   and next name (`aercio.silva`, skipping da/de/do/das/dos/e and one-letter words); taken too,
--   a number (`aercio.silva-2`). A name with no part of 2 characters falls back to the email.
-- * Everybody else, and imported people who could already log in (the admin who ran seed-admin,
--   linked by email): the email's local part made valid (`gt@rr.local` → `gt`; lower case;
--   anything but a–z, 0–9, `.`, `-`, `_` becomes `-`), numbered when taken (`ana-2`).
-- Last, any username still given twice (one person's natural choice is another's numbered one)
-- gets the person's id appended, so the migration never stops on the unique key.
--
-- Accents are folded as `username.ts` does (Unicode NFD, marks dropped): `username_accents`
-- lists every letter of U+00C0–U+017F that NFD turns into a plain a–z letter. Letters NFD keeps
-- (ø, ł, đ, ß, æ) are dropped, as in `username.ts`. Letters beyond U+017F are dropped here but
-- folded there; Portuguese names never have them, and migrations-username.test.ts checks that
-- both agree on the whole range.
--
-- MySQL commits each DDL statement on its own, so a failed run leaves some steps done. Every
-- step can run again: helper tables are dropped first, the column and the unique key are added
-- only when missing, and the backfill works the same usernames out again.
ALTER TABLE `users` MODIFY COLUMN `email` varchar(255);--> statement-breakpoint
SET @add_username = IF(
  (SELECT COUNT(*) FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'username') = 0,
  'ALTER TABLE `users` ADD `username` varchar(64)',
  'DO 0');--> statement-breakpoint
PREPARE add_username FROM @add_username;--> statement-breakpoint
EXECUTE add_username;--> statement-breakpoint
DEALLOCATE PREPARE add_username;--> statement-breakpoint
DROP TABLE IF EXISTS `username_backfill`;--> statement-breakpoint
DROP TABLE IF EXISTS `username_names`;--> statement-breakpoint
DROP TABLE IF EXISTS `username_accents`;--> statement-breakpoint
CREATE TABLE `username_accents` (
  `accented` varchar(1) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  `plain` char(1) NOT NULL
);--> statement-breakpoint
INSERT INTO `username_accents` (`accented`, `plain`) VALUES
  ('à', 'a'), ('á', 'a'), ('â', 'a'), ('ã', 'a'), ('ä', 'a'), ('å', 'a'), ('ç', 'c'), ('è', 'e'),
  ('é', 'e'), ('ê', 'e'), ('ë', 'e'), ('ì', 'i'), ('í', 'i'), ('î', 'i'), ('ï', 'i'), ('ñ', 'n'),
  ('ò', 'o'), ('ó', 'o'), ('ô', 'o'), ('õ', 'o'), ('ö', 'o'), ('ù', 'u'), ('ú', 'u'), ('û', 'u'),
  ('ü', 'u'), ('ý', 'y'), ('ÿ', 'y'), ('ā', 'a'), ('ă', 'a'), ('ą', 'a'), ('ć', 'c'), ('ĉ', 'c'),
  ('ċ', 'c'), ('č', 'c'), ('ď', 'd'), ('ē', 'e'), ('ĕ', 'e'), ('ė', 'e'), ('ę', 'e'), ('ě', 'e'),
  ('ĝ', 'g'), ('ğ', 'g'), ('ġ', 'g'), ('ģ', 'g'), ('ĥ', 'h'), ('ĩ', 'i'), ('ī', 'i'), ('ĭ', 'i'),
  ('į', 'i'), ('ĵ', 'j'), ('ķ', 'k'), ('ĺ', 'l'), ('ļ', 'l'), ('ľ', 'l'), ('ń', 'n'), ('ņ', 'n'),
  ('ň', 'n'), ('ō', 'o'), ('ŏ', 'o'), ('ő', 'o'), ('ŕ', 'r'), ('ŗ', 'r'), ('ř', 'r'), ('ś', 's'),
  ('ŝ', 's'), ('ş', 's'), ('š', 's'), ('ţ', 't'), ('ť', 't'), ('ũ', 'u'), ('ū', 'u'), ('ŭ', 'u'),
  ('ů', 'u'), ('ű', 'u'), ('ų', 'u'), ('ŵ', 'w'), ('ŷ', 'y'), ('ź', 'z'), ('ż', 'z'), ('ž', 'z');--> statement-breakpoint
-- Each person's name, lower case, with its accents folded one letter at a time.
CREATE TABLE `username_names` (
  `user_id` char(26) NOT NULL PRIMARY KEY,
  `folded_name` varchar(1024) NOT NULL
);--> statement-breakpoint
INSERT INTO `username_names` (`user_id`, `folded_name`)
WITH RECURSIVE `letters` (`user_id`, `position`, `letter`) AS (
  SELECT `id`, 1, SUBSTRING(LOWER(`name`), 1, 1) FROM `users` WHERE CHAR_LENGTH(`name`) > 0
  UNION ALL
  SELECT `letters`.`user_id`, `letters`.`position` + 1,
         SUBSTRING(LOWER(`u`.`name`), `letters`.`position` + 1, 1)
  FROM `letters` JOIN `users` `u` ON `u`.`id` = `letters`.`user_id`
  WHERE `letters`.`position` < CHAR_LENGTH(`u`.`name`)
)
SELECT `letters`.`user_id`,
       GROUP_CONCAT(COALESCE(`a`.`plain`, `letters`.`letter`) ORDER BY `letters`.`position` SEPARATOR '')
FROM `letters`
LEFT JOIN `username_accents` `a` ON `a`.`accented` = `letters`.`letter` COLLATE utf8mb4_bin
GROUP BY `letters`.`user_id`;--> statement-breakpoint
CREATE TABLE `username_backfill` (
  `user_id` char(26) NOT NULL PRIMARY KEY,
  `created_at` datetime(3) NOT NULL,
  `first_choice` varchar(64) NOT NULL,
  `second_choice` varchar(64) NOT NULL,
  `username` varchar(64)
);--> statement-breakpoint
INSERT INTO `username_backfill` (`user_id`, `created_at`, `first_choice`, `second_choice`)
SELECT `id`, `created_at`,
       IF(`uses_name`, LEFT(`first_name`, 64), `email_name`),
       CASE
         WHEN `uses_name` AND CHAR_LENGTH(`next_name`) >= 2
           THEN CONCAT(LEFT(`first_name`, 31), '.', LEFT(`next_name`, 31))
         WHEN `uses_name` THEN LEFT(`first_name`, 64)
         ELSE `email_name`
       END
FROM (
  SELECT `id`, `created_at`, `email_name`, `first_name`, `next_name`,
         `is_imported_without_password` AND CHAR_LENGTH(`first_name`) >= 2 AS `uses_name`
  FROM (
    SELECT `id`, `created_at`, `email_name`, `is_imported_without_password`,
           SUBSTRING_INDEX(`name_words`, ' ', 1) AS `first_name`,
           IF(LOCATE(' ', `name_words`) > 0,
              SUBSTRING_INDEX(SUBSTRING_INDEX(`name_words`, ' ', 2), ' ', -1),
              '') AS `next_name`
    FROM (
      SELECT `u`.`id`, `u`.`created_at`,
             `u`.`password_hash` IS NULL AND EXISTS (
               SELECT 1 FROM `external_refs` `r`
               WHERE `r`.`internal_id` = `u`.`id` AND `r`.`source` = 'runrunit'
                 AND `r`.`entity_type` = 'user'
             ) AS `is_imported_without_password`,
             -- The email's local part, made valid; `usuario` when fewer than 2 characters are left.
             (SELECT IF(CHAR_LENGTH(`slug`) < 2, 'usuario', `slug`) FROM (SELECT LEFT(
               REGEXP_REPLACE(
                 REGEXP_REPLACE(
                   REGEXP_REPLACE(LOWER(SUBSTRING_INDEX(`u`.`email`, '@', 1)), '[^a-z0-9._-]+', '-', 1, 0, 'c'),
                   '-{2,}', '-', 1, 0, 'c'),
                 '^[-.]+|[-.]+$', '', 1, 0, 'c'),
               64) AS `slug`) AS `email_slug`) AS `email_name`,
             -- The folded name's words, only letters and digits (case-sensitive 'c': under the ai_ci
             -- collation `[a-z]` would also keep letters like ſ that fold to s), without the words of fewer
             -- than 2 characters and da/das/de/do/dos/e; one space between them.
             TRIM(REGEXP_REPLACE(
               REGEXP_REPLACE(
                 CONCAT(' ', REGEXP_REPLACE(COALESCE(`n`.`folded_name`, ''), '[^a-z0-9[:space:]]', '', 1, 0, 'c'), ' '),
                 '[[:space:]](da|das|de|do|dos|e|[a-z0-9])(?=[[:space:]])', '', 1, 0, 'c'),
               '[[:space:]]+', ' ')) AS `name_words`
      FROM `users` `u`
      LEFT JOIN `username_names` `n` ON `n`.`user_id` = `u`.`id`
    ) AS `people`
  ) AS `words`
) AS `choices`;--> statement-breakpoint
-- The oldest person with a first choice gets it.
UPDATE `username_backfill` `b`
JOIN (
  SELECT `user_id`,
         ROW_NUMBER() OVER (PARTITION BY `first_choice` ORDER BY `created_at`, `user_id`) AS `number`
  FROM `username_backfill`
) AS `ranked` ON `ranked`.`user_id` = `b`.`user_id`
SET `b`.`username` = `b`.`first_choice`
WHERE `ranked`.`number` = 1;--> statement-breakpoint
-- The others get their second choice, numbered when it is taken or given to several.
UPDATE `username_backfill` `b`
JOIN (
  SELECT `r`.`user_id`,
         ROW_NUMBER() OVER (PARTITION BY `r`.`second_choice` ORDER BY `r`.`created_at`, `r`.`user_id`)
           + EXISTS (SELECT 1 FROM `username_backfill` `t` WHERE `t`.`username` = `r`.`second_choice`)
           AS `number`
  FROM `username_backfill` `r`
  WHERE `r`.`username` IS NULL
) AS `ranked` ON `ranked`.`user_id` = `b`.`user_id`
SET `b`.`username` = IF(
  `ranked`.`number` = 1,
  `b`.`second_choice`,
  CONCAT(LEFT(`b`.`second_choice`, 63 - CHAR_LENGTH(`ranked`.`number`)), '-', `ranked`.`number`)
);--> statement-breakpoint
-- Still twice (rare): all but the oldest get their id appended.
UPDATE `username_backfill` `b`
JOIN (
  SELECT `user_id`,
         ROW_NUMBER() OVER (PARTITION BY `username` ORDER BY `created_at`, `user_id`) AS `number`
  FROM `username_backfill`
) AS `ranked` ON `ranked`.`user_id` = `b`.`user_id`
SET `b`.`username` = CONCAT(LEFT(`b`.`username`, 37), '-', LOWER(`b`.`user_id`))
WHERE `ranked`.`number` > 1;--> statement-breakpoint
UPDATE `users`
JOIN `username_backfill` `b` ON `b`.`user_id` = `users`.`id`
SET `users`.`username` = `b`.`username`;--> statement-breakpoint
DROP TABLE `username_backfill`;--> statement-breakpoint
DROP TABLE `username_names`;--> statement-breakpoint
DROP TABLE `username_accents`;--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `username` varchar(64) NOT NULL;--> statement-breakpoint
SET @add_username_unique = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'users'
     AND index_name = 'users_username_unique') = 0,
  'ALTER TABLE `users` ADD CONSTRAINT `users_username_unique` UNIQUE(`username`)',
  'DO 0');--> statement-breakpoint
PREPARE add_username_unique FROM @add_username_unique;--> statement-breakpoint
EXECUTE add_username_unique;--> statement-breakpoint
DEALLOCATE PREPARE add_username_unique;--> statement-breakpoint
-- The readable layer (CLAUDE.md "Readable database"): the people and assignee views show the
-- username people log in with; the email stays, empty for people without one. Every view that
-- reads `users` is created again from its latest definition (0015_report_views, 0017_integrity):
-- altering `users` makes MySQL refresh the stored columns of those views, and the refresh can
-- read a column's nullability differently from a fresh CREATE VIEW (as createTestDb's copy does),
-- e.g. `report_task_history.done_by` NOT NULL instead of nullable.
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
      FROM companies) AS company ON company.id = team.company_id;
