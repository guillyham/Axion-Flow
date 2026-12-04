-- Integrity (spec §28, decided 2026-11-28). Deletes become real deletes that keep their history in
-- `events`, and the rules of what a delete does move into the database:
-- - What belongs only to a task (assignees, tags, chain, comments, files, notifications) is
--   ON DELETE CASCADE; a board's members, stages and chain rules, and a team's members, too.
-- - A link from another task (created from, main task, a chain item's created task, a comment's
--   copy) is ON DELETE SET NULL; `created_from_task_number` keeps the number as plain text.
-- - Everything else stays NO ACTION: deleting a board, stage, type, person... still in use is refused.
-- - `deleted_tasks` keeps the numbers of deleted tasks taken, so they are never given out again.
-- - CHECK constraints for what the code assumes (positive numbers, positions from 0, an aborted
--   stage is a done stage, a personal token has its person and a service token none).
-- - `events.task_id`, computed from the payload, so a task's log still finds the events of its
--   files and comments once those rows are gone.
--
-- Safe to run again. MySQL commits each DDL statement on its own, so a run that stops halfway (a
-- lost connection, a server restart, a statement refused) leaves part of this done and the
-- migration not recorded; the next run starts again from the top. So every step either can run
-- twice (CREATE ... IF NOT EXISTS, UPDATEs and DELETEs that find nothing the second time) or is
-- guarded: prepared from a string, it runs only while information_schema says it has not happened
-- yet, else `DO 0`. The migrator runs all of this on one connection, so `@rr_step` and
-- `@rr_has_soft_deletes` carry from one statement to the next.
--
-- The steps, in order:
-- 1. `deleted_tasks` and `tasks.created_from_task_number`.
-- 2. Rows soft-deleted before this migration are removed, with what hangs off them, so the
--    `deleted_at` columns can go. Their history already holds their `*.deleted` events. Their files
--    stay on disk: `pnpm db:check` lists them as files without rows.
-- 3. Data the new constraints would refuse is fixed first (each fix says what and why), so adding
--    a constraint never fails halfway on real data.
-- 4. Foreign keys get their ON DELETE rules: dropped and added again, because MySQL can neither
--    change one in place nor drop and add one of the same name in one statement.
-- 5. Per table, one ALTER adds its UNIQUE, CHECKs and index and drops `deleted_at`.
-- 6. `events.task_id`.
-- 7. `report_tasks` shows `created_from_task_number`.
-- 8. `report_task_history` created again, to refresh its column details.
CREATE TABLE IF NOT EXISTS `deleted_tasks` (
	`task_id` char(26) NOT NULL,
	`company_id` char(26) NOT NULL,
	`number` int NOT NULL,
	`title` varchar(500) NOT NULL,
	`deleted_at` datetime(3) NOT NULL,
	CONSTRAINT `deleted_tasks_task_id` PRIMARY KEY(`task_id`),
	CONSTRAINT `deleted_tasks_company_number_unique` UNIQUE(`company_id`,`number`),
	CONSTRAINT `deleted_tasks_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND COLUMN_NAME = 'created_from_task_number'), 'ALTER TABLE `tasks` ADD `created_from_task_number` int', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
UPDATE `tasks` `t` JOIN `tasks` `origin` ON `origin`.`id` = `t`.`created_from_task_id` SET `t`.`created_from_task_number` = `origin`.`number` WHERE `t`.`created_from_task_number` IS NULL;--> statement-breakpoint
-- 2. The purge of soft-deleted rows. It reads the `deleted_at` columns, so it runs only while all
-- three are still there; once step 5 has dropped one of them, the purge had already finished.
SET @rr_has_soft_deletes = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'deleted_at' AND TABLE_NAME IN ('tasks', 'task_comments', 'attachments')) = 3;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'INSERT INTO `deleted_tasks` (`task_id`, `company_id`, `number`, `title`, `deleted_at`) SELECT `t`.`id`, `t`.`company_id`, `t`.`number`, `t`.`title`, `t`.`deleted_at` FROM `tasks` `t` WHERE `t`.`deleted_at` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `deleted_tasks` `d` WHERE `d`.`task_id` = `t`.`id`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'DELETE `n` FROM `notifications` `n` JOIN `tasks` `t` ON `t`.`id` = `n`.`task_id` WHERE `t`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'DELETE `n` FROM `notifications` `n` JOIN `task_comments` `c` ON `c`.`id` = JSON_UNQUOTE(JSON_EXTRACT(`n`.`data`, ''$.commentId'')) WHERE `c`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'DELETE `tt` FROM `task_tags` `tt` JOIN `tasks` `t` ON `t`.`id` = `tt`.`task_id` WHERE `t`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'DELETE `a` FROM `task_assignees` `a` JOIN `tasks` `t` ON `t`.`id` = `a`.`task_id` WHERE `t`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'DELETE `f` FROM `attachments` `f` JOIN `tasks` `t` ON `t`.`id` = `f`.`task_id` LEFT JOIN `task_comments` `c` ON `c`.`id` = `f`.`comment_id` WHERE `f`.`deleted_at` IS NOT NULL OR `t`.`deleted_at` IS NOT NULL OR `c`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'UPDATE `task_followups` `i` JOIN `tasks` `t` ON `t`.`id` = `i`.`created_task_id` SET `i`.`created_task_id` = NULL WHERE `t`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'DELETE `i` FROM `task_followups` `i` JOIN `tasks` `t` ON `t`.`id` = `i`.`task_id` WHERE `t`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'UPDATE `tasks` `t` JOIN `tasks` `main` ON `main`.`id` = `t`.`main_task_id` SET `t`.`main_task_id` = NULL WHERE `main`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'UPDATE `tasks` `t` JOIN `tasks` `origin` ON `origin`.`id` = `t`.`created_from_task_id` SET `t`.`created_from_task_id` = NULL WHERE `origin`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'UPDATE `task_comments` `copy` JOIN `task_comments` `original` ON `original`.`id` = `copy`.`copy_of_comment_id` JOIN `tasks` `t` ON `t`.`id` = `original`.`task_id` SET `copy`.`copy_of_comment_id` = NULL WHERE `original`.`deleted_at` IS NOT NULL OR `t`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'DELETE `c` FROM `task_comments` `c` JOIN `tasks` `t` ON `t`.`id` = `c`.`task_id` WHERE `c`.`deleted_at` IS NOT NULL OR `t`.`deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(@rr_has_soft_deletes, 'DELETE FROM `tasks` WHERE `deleted_at` IS NOT NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
DELETE `r` FROM `external_refs` `r` JOIN `deleted_tasks` `d` ON `d`.`task_id` = `r`.`internal_id` WHERE `r`.`entity_type` = 'task';--> statement-breakpoint
-- 3. Data the new constraints would refuse. The app and the importer never write any of it; it can
-- only come from rows edited by hand. Each fix keeps the row and changes as little as it can.
-- Moving in two steps (+1000000, then -1000000) keeps a UNIQUE key from tripping while rows shift.
--
-- Assignees: one person per place in a task's list, places from 0
-- (`task_assignees_task_position_unique`, `task_assignees_position_check`). A task with two people
-- in one place, or a place below 0, gets its list numbered again from 0 in the order it had
-- (place, then person).
UPDATE `task_assignees` `a` JOIN (
  SELECT `task_id`, `user_id`, ROW_NUMBER() OVER (PARTITION BY `task_id` ORDER BY `position`, `user_id`) - 1 AS `new_position`
  FROM `task_assignees`
  WHERE `task_id` IN (SELECT `task_id` FROM `task_assignees` GROUP BY `task_id` HAVING COUNT(*) <> COUNT(DISTINCT `position`) OR MIN(`position`) < 0)
) `r` ON `r`.`task_id` = `a`.`task_id` AND `r`.`user_id` = `a`.`user_id`
SET `a`.`position` = `r`.`new_position` + 1000000;--> statement-breakpoint
UPDATE `task_assignees` SET `position` = `position` - 1000000 WHERE `position` >= 1000000;--> statement-breakpoint
-- API tokens (`api_tokens_kind_user_check`): a service token belongs to the company, not to a
-- person, so a `user_id` on one is cleared and it keeps working as the service token it is. A
-- personal token without its person cannot be given back to anyone: it is revoked, and kept as a
-- service token that works for nobody.
UPDATE `api_tokens` SET `user_id` = NULL WHERE `kind` = 'service' AND `user_id` IS NOT NULL;--> statement-breakpoint
UPDATE `api_tokens` SET `kind` = 'service', `revoked_at` = COALESCE(`revoked_at`, UTC_TIMESTAMP(3)) WHERE `kind` = 'personal' AND `user_id` IS NULL;--> statement-breakpoint
-- Stages (`board_stages_aborted_is_done_check`): "aborted" only means something on a done stage
-- (spec §22). A stage marked aborted that is not a done stage loses the mark and keeps its time
-- behaviour, which is what decides how its tasks count.
UPDATE `board_stages` SET `is_aborted` = false WHERE `is_aborted` AND `time_behaviour` <> 'done';--> statement-breakpoint
-- Durations: a maximum duration of 0 minutes or less means nothing; it becomes "no limit" (null),
-- which is what an empty one already means. A negative standard effort becomes "not set".
UPDATE `board_chain_rules` SET `max_duration_minutes` = NULL WHERE `max_duration_minutes` <= 0;--> statement-breakpoint
UPDATE `task_followups` SET `max_duration_minutes` = NULL WHERE `max_duration_minutes` <= 0;--> statement-breakpoint
UPDATE `task_types` SET `standard_effort_minutes` = NULL WHERE `standard_effort_minutes` < 0;--> statement-breakpoint
-- Sizes (`attachments_size_check`): a file's size is never below 0; a negative one becomes 0.
UPDATE `attachments` SET `size_bytes` = 0 WHERE `size_bytes` < 0;--> statement-breakpoint
-- Chain positions and rounds (`board_chain_rules_position_check`, `task_followups_position_check`,
-- `task_followups_round_check`): a list whose first place is below 0 moves up to start at 0, and
-- a chain whose first round is below 1 moves up to start at 1. The order stays the same.
UPDATE `board_chain_rules` `r` JOIN (
  SELECT `board_id`, `trigger_type_id`, MIN(`position`) AS `lowest` FROM `board_chain_rules` GROUP BY `board_id`, `trigger_type_id` HAVING MIN(`position`) < 0
) `g` ON `g`.`board_id` = `r`.`board_id` AND `g`.`trigger_type_id` = `r`.`trigger_type_id`
SET `r`.`position` = `r`.`position` - `g`.`lowest` + 1000000;--> statement-breakpoint
UPDATE `board_chain_rules` SET `position` = `position` - 1000000 WHERE `position` >= 1000000;--> statement-breakpoint
UPDATE `task_followups` `i` JOIN (
  SELECT `task_id`, MIN(`round`) AS `lowest` FROM `task_followups` GROUP BY `task_id` HAVING MIN(`round`) < 1
) `g` ON `g`.`task_id` = `i`.`task_id`
SET `i`.`round` = `i`.`round` - `g`.`lowest` + 1 + 1000000;--> statement-breakpoint
UPDATE `task_followups` SET `round` = `round` - 1000000 WHERE `round` >= 1000000;--> statement-breakpoint
UPDATE `task_followups` `i` JOIN (
  SELECT `task_id`, `round`, MIN(`position`) AS `lowest` FROM `task_followups` GROUP BY `task_id`, `round` HAVING MIN(`position`) < 0
) `g` ON `g`.`task_id` = `i`.`task_id` AND `g`.`round` = `i`.`round`
SET `i`.`position` = `i`.`position` - `g`.`lowest` + 1000000;--> statement-breakpoint
UPDATE `task_followups` SET `position` = `position` - 1000000 WHERE `position` >= 1000000;--> statement-breakpoint
-- Task numbers start at 1 (`tasks_number_check`). A task numbered 0 or below gets the next free
-- numbers of its company, in the order the tasks were created, after every number used (deleted
-- ones included). Then a counter below 0 becomes 0 (`task_counters_last_number_check`), and each
-- company's counter is raised to its highest number, so the next task never collides.
UPDATE `tasks` `t` JOIN (
  SELECT `x`.`id`, GREATEST(`h`.`highest`, 0) + ROW_NUMBER() OVER (PARTITION BY `x`.`company_id` ORDER BY `x`.`created_at`, `x`.`id`) AS `new_number`
  FROM `tasks` `x`
  JOIN (SELECT `company_id`, MAX(`number`) AS `highest` FROM (SELECT `company_id`, `number` FROM `tasks` UNION ALL SELECT `company_id`, `number` FROM `deleted_tasks`) `used` GROUP BY `company_id`) `h` ON `h`.`company_id` = `x`.`company_id`
  WHERE `x`.`number` <= 0
) `r` ON `r`.`id` = `t`.`id`
SET `t`.`number` = `r`.`new_number`;--> statement-breakpoint
UPDATE `task_counters` SET `last_number` = 0 WHERE `last_number` < 0;--> statement-breakpoint
UPDATE `task_counters` `c` JOIN (SELECT `company_id`, MAX(`number`) AS `highest` FROM `tasks` GROUP BY `company_id`) `t` ON `t`.`company_id` = `c`.`company_id`
SET `c`.`last_number` = `t`.`highest` WHERE `c`.`last_number` < `t`.`highest`;--> statement-breakpoint
-- 4. Foreign keys with their ON DELETE rule. The old one (NO ACTION) is dropped only while it is
-- still the old one, and the new one is added only while it is missing.
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'attachments_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `attachments` DROP FOREIGN KEY `attachments_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'attachments' AND CONSTRAINT_NAME = 'attachments_task_id_tasks_id_fk'), 'ALTER TABLE `attachments` ADD CONSTRAINT `attachments_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'attachments_comment_id_task_comments_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `attachments` DROP FOREIGN KEY `attachments_comment_id_task_comments_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'attachments' AND CONSTRAINT_NAME = 'attachments_comment_id_task_comments_id_fk'), 'ALTER TABLE `attachments` ADD CONSTRAINT `attachments_comment_id_task_comments_id_fk` FOREIGN KEY (`comment_id`) REFERENCES `task_comments`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'board_chain_rules_board_id_boards_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `board_chain_rules` DROP FOREIGN KEY `board_chain_rules_board_id_boards_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'board_chain_rules' AND CONSTRAINT_NAME = 'board_chain_rules_board_id_boards_id_fk'), 'ALTER TABLE `board_chain_rules` ADD CONSTRAINT `board_chain_rules_board_id_boards_id_fk` FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'board_members_board_id_boards_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `board_members` DROP FOREIGN KEY `board_members_board_id_boards_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'board_members' AND CONSTRAINT_NAME = 'board_members_board_id_boards_id_fk'), 'ALTER TABLE `board_members` ADD CONSTRAINT `board_members_board_id_boards_id_fk` FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'board_stages_board_id_boards_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `board_stages` DROP FOREIGN KEY `board_stages_board_id_boards_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'board_stages' AND CONSTRAINT_NAME = 'board_stages_board_id_boards_id_fk'), 'ALTER TABLE `board_stages` ADD CONSTRAINT `board_stages_board_id_boards_id_fk` FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'notifications_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `notifications` DROP FOREIGN KEY `notifications_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND CONSTRAINT_NAME = 'notifications_task_id_tasks_id_fk'), 'ALTER TABLE `notifications` ADD CONSTRAINT `notifications_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'task_assignees_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `task_assignees` DROP FOREIGN KEY `task_assignees_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_assignees' AND CONSTRAINT_NAME = 'task_assignees_task_id_tasks_id_fk'), 'ALTER TABLE `task_assignees` ADD CONSTRAINT `task_assignees_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'task_comments_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `task_comments` DROP FOREIGN KEY `task_comments_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_comments' AND CONSTRAINT_NAME = 'task_comments_task_id_tasks_id_fk'), 'ALTER TABLE `task_comments` ADD CONSTRAINT `task_comments_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'task_comments_copy_of_comment_id_task_comments_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `task_comments` DROP FOREIGN KEY `task_comments_copy_of_comment_id_task_comments_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_comments' AND CONSTRAINT_NAME = 'task_comments_copy_of_comment_id_task_comments_id_fk'), 'ALTER TABLE `task_comments` ADD CONSTRAINT `task_comments_copy_of_comment_id_task_comments_id_fk` FOREIGN KEY (`copy_of_comment_id`) REFERENCES `task_comments`(`id`) ON DELETE set null ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'task_followups_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `task_followups` DROP FOREIGN KEY `task_followups_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_followups' AND CONSTRAINT_NAME = 'task_followups_task_id_tasks_id_fk'), 'ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'task_followups_created_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `task_followups` DROP FOREIGN KEY `task_followups_created_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_followups' AND CONSTRAINT_NAME = 'task_followups_created_task_id_tasks_id_fk'), 'ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_created_task_id_tasks_id_fk` FOREIGN KEY (`created_task_id`) REFERENCES `tasks`(`id`) ON DELETE set null ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'task_tags_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `task_tags` DROP FOREIGN KEY `task_tags_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_tags' AND CONSTRAINT_NAME = 'task_tags_task_id_tasks_id_fk'), 'ALTER TABLE `task_tags` ADD CONSTRAINT `task_tags_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'tasks_created_from_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `tasks` DROP FOREIGN KEY `tasks_created_from_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND CONSTRAINT_NAME = 'tasks_created_from_task_id_tasks_id_fk'), 'ALTER TABLE `tasks` ADD CONSTRAINT `tasks_created_from_task_id_tasks_id_fk` FOREIGN KEY (`created_from_task_id`) REFERENCES `tasks`(`id`) ON DELETE set null ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'tasks_main_task_id_tasks_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `tasks` DROP FOREIGN KEY `tasks_main_task_id_tasks_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND CONSTRAINT_NAME = 'tasks_main_task_id_tasks_id_fk'), 'ALTER TABLE `tasks` ADD CONSTRAINT `tasks_main_task_id_tasks_id_fk` FOREIGN KEY (`main_task_id`) REFERENCES `tasks`(`id`) ON DELETE set null ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'team_members_team_id_teams_id_fk' AND DELETE_RULE = 'NO ACTION'), 'ALTER TABLE `team_members` DROP FOREIGN KEY `team_members_team_id_teams_id_fk`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'team_members' AND CONSTRAINT_NAME = 'team_members_team_id_teams_id_fk'), 'ALTER TABLE `team_members` ADD CONSTRAINT `team_members_team_id_teams_id_fk` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE cascade ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- 5. Per table, one ALTER (all of it or none), run while its first new constraint is missing.
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'api_tokens' AND CONSTRAINT_NAME = 'api_tokens_kind_user_check'), 'ALTER TABLE `api_tokens` ADD CONSTRAINT `api_tokens_kind_user_check` CHECK ((`api_tokens`.`kind` = ''personal'') = (`api_tokens`.`user_id` is not null))', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'attachments' AND CONSTRAINT_NAME = 'attachments_size_check'), 'ALTER TABLE `attachments` ADD CONSTRAINT `attachments_size_check` CHECK (`attachments`.`size_bytes` >= 0), ADD INDEX `attachments_file_key_idx` (`file_key`), DROP COLUMN `deleted_at`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'board_chain_rules' AND CONSTRAINT_NAME = 'board_chain_rules_position_check'), 'ALTER TABLE `board_chain_rules` ADD CONSTRAINT `board_chain_rules_position_check` CHECK (`board_chain_rules`.`position` >= 0), ADD CONSTRAINT `board_chain_rules_max_duration_check` CHECK (`board_chain_rules`.`max_duration_minutes` > 0)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'board_stages' AND CONSTRAINT_NAME = 'board_stages_aborted_is_done_check'), 'ALTER TABLE `board_stages` ADD CONSTRAINT `board_stages_aborted_is_done_check` CHECK (not `board_stages`.`is_aborted` or `board_stages`.`time_behaviour` = ''done'')', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_assignees' AND CONSTRAINT_NAME = 'task_assignees_task_position_unique'), 'ALTER TABLE `task_assignees` ADD CONSTRAINT `task_assignees_task_position_unique` UNIQUE(`task_id`,`position`), ADD CONSTRAINT `task_assignees_position_check` CHECK (`task_assignees`.`position` >= 0)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'task_comments' AND COLUMN_NAME = 'deleted_at'), 'ALTER TABLE `task_comments` DROP COLUMN `deleted_at`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_counters' AND CONSTRAINT_NAME = 'task_counters_last_number_check'), 'ALTER TABLE `task_counters` ADD CONSTRAINT `task_counters_last_number_check` CHECK (`task_counters`.`last_number` >= 0)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_followups' AND CONSTRAINT_NAME = 'task_followups_round_check'), 'ALTER TABLE `task_followups` ADD CONSTRAINT `task_followups_round_check` CHECK (`task_followups`.`round` >= 1), ADD CONSTRAINT `task_followups_position_check` CHECK (`task_followups`.`position` >= 0), ADD CONSTRAINT `task_followups_max_duration_check` CHECK (`task_followups`.`max_duration_minutes` > 0)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'task_types' AND CONSTRAINT_NAME = 'task_types_standard_effort_check'), 'ALTER TABLE `task_types` ADD CONSTRAINT `task_types_standard_effort_check` CHECK (`task_types`.`standard_effort_minutes` >= 0)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND CONSTRAINT_NAME = 'tasks_number_check'), 'ALTER TABLE `tasks` ADD CONSTRAINT `tasks_number_check` CHECK (`tasks`.`number` > 0), DROP COLUMN `deleted_at`', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'events' AND COLUMN_NAME = 'task_id'), 'ALTER TABLE `events` ADD `task_id` char(26) GENERATED ALWAYS AS (coalesce(json_unquote(json_extract(payload, ''$.taskId'')), json_unquote(json_extract(payload, ''$.after.taskId'')))) VIRTUAL, ADD INDEX `events_task_seq_idx` (`task_id`,`seq`)', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
-- 7. `report_tasks` (0015) gains `created_from_task_number`, the task this one was made from
-- (docs/database.md). The rest of the view is as 0015 wrote it. CREATE OR REPLACE runs twice.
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
LEFT JOIN task_followups AS followup ON followup.created_task_id = task.id;
--> statement-breakpoint
-- 8. `report_task_history` (0015) again, unchanged: the ALTERs above leave MySQL's stored column
-- details of a view that reads `events` stale (`done_by` read as NOT NULL), so a database that
-- ran 0015 then 0017 would describe the view differently from one made fresh
-- (testing.regression.test.ts compares them). Creating it again refreshes them.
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
LEFT JOIN task_types AS after_type ON after_type.id = event.payload->>'$.after.typeId';
