-- Ids compare by their bytes (the "C" collation) instead of the rr_ci ICU collation.
--
-- Ids are ULIDs (newId() in @rr/shared): 26 upper-case Crockford base32 characters, so folding
-- case and accents buys nothing for them, while every hash join, hash aggregate and hashed
-- subplan on an id hashed it through ICU, 3 to 6 times slower on 80,000 tasks
-- (docs/reports/2026-12-03-scale-simulation.md, proposal A). Text people search (names, titles,
-- e-mails, usernames) keeps rr_ci.
--
-- The ids are every char(26) column (all of them hold ULIDs) and events.actor_id, which holds the
-- id of the person or token that acted and is joined to users.id and api_tokens.id.
--
-- PostgreSQL refuses to change a column's collation while a view or a generated column reads it,
-- and the two sides of a foreign key must change together, so this migration sets those aside,
-- changes the columns and puts them back. The views are recreated from PostgreSQL's own copy of
-- their definitions, so they stay what the earlier migrations wrote (one exception, in step 1),
-- with their owner and grants (such as the
-- spreadsheet reader's, packages/db/sql/report-reader.sql). One block, so nothing outlives it:
-- no temporary tables, which need a privilege the migrating role may not have.
DO $$
DECLARE
  restore_views text[];
  drop_foreign_keys text[];
  restore_foreign_keys text[];
  alter_id_columns text[];
  analyze_tables text[];
  statement text;
BEGIN
  -- 1. The views (all report_*), each as CREATE VIEW, its owner and its grants, in the order
  -- they were first created. A grant to PUBLIC is grantee 0 in the catalogue.
  --
  -- One change to the definitions: report_task_history, report_task_reopenings and
  -- report_column_rule_bypasses show who acted through a token as COALESCE(token.name,
  -- actor_id), the raw id once the token is gone. With actor_id on "C" and the name on rr_ci,
  -- PostgreSQL cannot pick a collation for that column, so the id is read as rr_ci there: the
  -- column stays exactly what it was.
  SELECT array_agg(view_statement.text ORDER BY view_statement.view_oid, view_statement.step)
  INTO restore_views
  FROM (
    SELECT saved_view.oid AS view_oid, 1 AS step,
           format('CREATE VIEW %I AS %s', saved_view.relname,
                  regexp_replace(pg_get_viewdef(saved_view.oid),
                                 'COALESCE\((\w+)\.name, (\w+)\.actor_id\)',
                                 'COALESCE(\1.name, (\2.actor_id COLLATE rr_ci))', 'g')) AS text
    FROM pg_class saved_view
    WHERE saved_view.relnamespace = 'public'::regnamespace AND saved_view.relkind = 'v'
    UNION ALL
    SELECT saved_view.oid, 2,
           format('ALTER VIEW %I OWNER TO %I', saved_view.relname, pg_get_userbyid(saved_view.relowner))
    FROM pg_class saved_view
    WHERE saved_view.relnamespace = 'public'::regnamespace AND saved_view.relkind = 'v'
      AND saved_view.relowner <> (SELECT oid FROM pg_roles WHERE rolname = current_user)
    UNION ALL
    SELECT saved_view.oid, 3,
           format('GRANT %s ON %I TO %s%s',
                  view_grant.privilege_type,
                  saved_view.relname,
                  CASE WHEN view_grant.grantee = 0 THEN 'PUBLIC'
                       ELSE quote_ident(pg_get_userbyid(view_grant.grantee)) END,
                  CASE WHEN view_grant.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END)
    FROM pg_class saved_view
    CROSS JOIN LATERAL aclexplode(saved_view.relacl) view_grant
    WHERE saved_view.relnamespace = 'public'::regnamespace AND saved_view.relkind = 'v'
      AND view_grant.grantee <> saved_view.relowner
  ) view_statement;

  SELECT 'DROP VIEW ' || string_agg(format('%I', relname), ', ')
  INTO statement
  FROM pg_class
  WHERE relnamespace = 'public'::regnamespace AND relkind = 'v';
  IF statement IS NOT NULL THEN
    EXECUTE statement;
  END IF;

  -- 2. The running timer's person is generated from user_id, and PostgreSQL cannot change a
  -- column a generated column reads. It comes back below exactly as 0001_baseline wrote it.
  ALTER TABLE time_entries DROP COLUMN running_user_id;

  -- 3. The id columns, and the foreign keys that use one on either side.
  WITH id_columns AS (
    SELECT owner_table.oid AS table_oid, owner_table.relname AS table_name,
           id_column.attnum AS column_number, id_column.attname AS column_name,
           format_type(id_column.atttypid, id_column.atttypmod) AS column_type
    FROM pg_attribute id_column
    JOIN pg_class owner_table ON owner_table.oid = id_column.attrelid
    WHERE owner_table.relnamespace = 'public'::regnamespace
      AND owner_table.relkind = 'r'
      AND id_column.attnum > 0
      AND NOT id_column.attisdropped
      AND id_column.attcollation = 'rr_ci'::regcollation
      AND (format_type(id_column.atttypid, id_column.atttypmod) = 'character(26)'
           OR (owner_table.relname = 'events' AND id_column.attname = 'actor_id'))
  ),
  id_foreign_keys AS (
    SELECT foreign_key.conrelid::regclass::text AS table_name,
           foreign_key.conname AS constraint_name,
           pg_get_constraintdef(foreign_key.oid) AS definition
    FROM pg_constraint foreign_key
    WHERE foreign_key.contype = 'f'
      AND EXISTS (
        SELECT FROM id_columns
        WHERE (id_columns.table_oid = foreign_key.conrelid
               AND id_columns.column_number = ANY (foreign_key.conkey))
           OR (id_columns.table_oid = foreign_key.confrelid
               AND id_columns.column_number = ANY (foreign_key.confkey))
      )
  ),
  -- One ALTER TABLE per table, so each table's indexes are rebuilt once.
  table_changes AS (
    SELECT format('ALTER TABLE %I %s', table_name,
                  string_agg(format('ALTER COLUMN %I TYPE %s COLLATE "C"', column_name, column_type),
                             ', ' ORDER BY column_number)) AS text
    FROM id_columns
    GROUP BY table_name
  )
  SELECT
    (SELECT array_agg(format('ALTER TABLE %s DROP CONSTRAINT %I', table_name, constraint_name))
     FROM id_foreign_keys),
    (SELECT array_agg(format('ALTER TABLE %s ADD CONSTRAINT %I %s', table_name, constraint_name, definition))
     FROM id_foreign_keys),
    (SELECT array_agg(text ORDER BY text) FROM table_changes),
    (SELECT array_agg(DISTINCT format('ANALYZE %I', table_name)) FROM id_columns)
  INTO drop_foreign_keys, restore_foreign_keys, alter_id_columns, analyze_tables;

  FOREACH statement IN ARRAY coalesce(drop_foreign_keys, '{}') LOOP
    EXECUTE statement;
  END LOOP;

  -- 4. The change itself.
  FOREACH statement IN ARRAY coalesce(alter_id_columns, '{}') LOOP
    EXECUTE statement;
  END LOOP;

  -- 5. Everything set aside comes back: the running timer's person (at most one running timer
  -- per person), the foreign keys (checked again as they are added) and the views.
  ALTER TABLE time_entries ADD COLUMN running_user_id char(26) COLLATE "C"
    GENERATED ALWAYS AS ((case when source = 'timer' and ended_at is null then user_id end)) STORED;
  ALTER TABLE time_entries ADD CONSTRAINT time_entries_running_user_unique UNIQUE (running_user_id);

  FOREACH statement IN ARRAY coalesce(restore_foreign_keys, '{}') LOOP
    EXECUTE statement;
  END LOOP;

  FOREACH statement IN ARRAY coalesce(restore_views, '{}') LOOP
    EXECUTE statement;
  END LOOP;

  -- 6. Changing a column's type forgets its statistics. Without them the planner guesses every
  -- join on ids until autovacuum comes by, so they are gathered again now.
  FOREACH statement IN ARRAY coalesce(analyze_tables, '{}') LOOP
    EXECUTE statement;
  END LOOP;
END
$$;
