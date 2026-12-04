-- Optional image pins on ordinary task comments. Existing comments keep a NULL anchor.
-- The anchor is a snapshot: deleting the file leaves the comment and its historical reference.
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'task_comments' AND COLUMN_NAME = 'image_anchor'), 'ALTER TABLE `task_comments` ADD COLUMN `image_anchor` json NULL', 'DO 0');
--> statement-breakpoint
PREPARE rr_step FROM @rr_step;
--> statement-breakpoint
EXECUTE rr_step;
--> statement-breakpoint
DEALLOCATE PREPARE rr_step;
--> statement-breakpoint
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
  company.id AS company_id,
  JSON_UNQUOTE(JSON_EXTRACT(task_comment.image_anchor, '$.attachmentId')) AS image_attachment_id,
  CAST(JSON_UNQUOTE(JSON_EXTRACT(task_comment.image_anchor, '$.x')) AS DECIMAL(12,6)) * 100 AS image_x_percent,
  CAST(JSON_UNQUOTE(JSON_EXTRACT(task_comment.image_anchor, '$.y')) AS DECIMAL(12,6)) * 100 AS image_y_percent
FROM task_comments AS task_comment
JOIN tasks AS task ON task.id = task_comment.task_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = task_comment.company_id
JOIN users AS author ON author.id = task_comment.author_id;
