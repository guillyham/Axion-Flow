-- Repairs "Buscar em tudo" on databases that ran 0025 before it switched stopwords off. That
-- 0025 made `tasks.entered_stage_at` NOT NULL, which rebuilds `tasks` and with it the FULLTEXT
-- indexes, under MySQL's default English stopwords: every two-letter piece holding "a" or "i"
-- was dropped, and "pix" stopped finding "Integração Pix". See 0023 for why stopwords are off.
--
-- Only the two search indexes are dropped and built again, with stopwords off. Both are dropped
-- before either is built: while one FULLTEXT index is left, InnoDB keeps the table's full-text
-- settings, stopwords included, and a new index takes them from there. Not a whole-table
-- rebuild (`ALTER TABLE … ENGINE`): MySQL would then work out the columns of every view over
-- `tasks` again and could describe them differently from a freshly made database. Each index is
-- dropped only when present, so this can run again.
SET SESSION innodb_ft_enable_stopword = OFF;--> statement-breakpoint
SET @drop_title_search = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tasks' AND index_name = 'tasks_title_search') > 0,
  'DROP INDEX `tasks_title_search` ON `tasks`',
  'DO 0');--> statement-breakpoint
PREPARE drop_title_search FROM @drop_title_search;--> statement-breakpoint
EXECUTE drop_title_search;--> statement-breakpoint
DEALLOCATE PREPARE drop_title_search;--> statement-breakpoint
SET @drop_description_search = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tasks'
     AND index_name = 'tasks_description_search') > 0,
  'DROP INDEX `tasks_description_search` ON `tasks`',
  'DO 0');--> statement-breakpoint
PREPARE drop_description_search FROM @drop_description_search;--> statement-breakpoint
EXECUTE drop_description_search;--> statement-breakpoint
DEALLOCATE PREPARE drop_description_search;--> statement-breakpoint
CREATE FULLTEXT INDEX `tasks_title_search` ON `tasks` (`title`) WITH PARSER ngram;--> statement-breakpoint
CREATE FULLTEXT INDEX `tasks_description_search` ON `tasks` (`description`) WITH PARSER ngram;--> statement-breakpoint
SET SESSION innodb_ft_enable_stopword = ON;
