-- "Buscar em tudo" (the top bar's global search): full-text indexes on the task's title and
-- description, so a word or part of a word finds a task among tens of thousands without reading
-- every row.
--
-- Why FULLTEXT with the ngram parser, and not a normalised title column with LIKE:
-- * The columns already use utf8mb4_0900_ai_ci, so comparisons ignore case and accents
--   ("alteracao" finds "Alteração") without a second, folded copy of the text to keep in sync.
-- * `LIKE '%boleto%'` cannot use a B-tree index (the leading %), so it reads every title and, for
--   descriptions, every MEDIUMTEXT: fine at 3,000 tasks, slow at 60,000+. A FULLTEXT index can.
-- * The ngram parser (2-character tokens, MySQL's default `ngram_token_size`) indexes pieces of
--   words, so "bolet" finds "Boletos": the built-in word parser only matches whole words.
--
-- Stopwords are turned off for these indexes. InnoDB's default list is English ("a", "i", "in",
-- "on"…), and the ngram parser drops every token that contains a stopword: with it on, most
-- Portuguese two-letter pieces ("al", "ra", "ia") would never be indexed.
--
-- Two indexes, not one over both columns: a title match ranks above a description match, and
-- MATCH() must name exactly the columns of one index.
-- Can run again (a stop halfway, or the migration tests running the last migration twice): each
-- index is created only when missing.
SET SESSION innodb_ft_enable_stopword = OFF;--> statement-breakpoint
SET @add_title_search = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tasks' AND index_name = 'tasks_title_search') = 0,
  'CREATE FULLTEXT INDEX `tasks_title_search` ON `tasks` (`title`) WITH PARSER ngram',
  'DO 0');--> statement-breakpoint
PREPARE add_title_search FROM @add_title_search;--> statement-breakpoint
EXECUTE add_title_search;--> statement-breakpoint
DEALLOCATE PREPARE add_title_search;--> statement-breakpoint
SET @add_description_search = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'tasks'
     AND index_name = 'tasks_description_search') = 0,
  'CREATE FULLTEXT INDEX `tasks_description_search` ON `tasks` (`description`) WITH PARSER ngram',
  'DO 0');--> statement-breakpoint
PREPARE add_description_search FROM @add_description_search;--> statement-breakpoint
EXECUTE add_description_search;--> statement-breakpoint
DEALLOCATE PREPARE add_description_search;--> statement-breakpoint
SET SESSION innodb_ft_enable_stopword = ON;
