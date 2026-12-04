-- Titles selected in Nova tarefa belong to the chain step until its task is created.
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'task_followups' AND COLUMN_NAME = 'planned_title'), 'ALTER TABLE task_followups ADD COLUMN planned_title varchar(500) NULL', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;--> statement-breakpoint
CREATE OR REPLACE VIEW report_task_followups AS
SELECT main.number AS main_task_number, main.title AS main_task_title,
  item.round AS chain_round, item.position + 1 AS step_number,
  kind.name AS task_type_name, item.planned_title,
  item.max_duration_minutes / 60.0 AS maximum_duration_hours,
  created.number AS created_task_number, created.title AS created_task_title,
  item.company_id, item.task_id AS main_task_id, item.id AS followup_id
FROM task_followups item
JOIN tasks main ON main.id = item.task_id
JOIN task_types kind ON kind.id = item.type_id
LEFT JOIN tasks created ON created.id = item.created_task_id;
