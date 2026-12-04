-- Live spreadsheet totals use the same saved-shift rule as the API. Finished entries keep their
-- recorded seconds. No saved schedule means unrestricted counting; time off always excludes a day.
-- UTC-offset periods handle repeated/skipped local hours without depending on MySQL time-zone tables.
DROP FUNCTION IF EXISTS counted_timer_seconds;--> statement-breakpoint
CREATE FUNCTION counted_timer_seconds(
  timer_user_id CHAR(26), timer_company_id CHAR(26), activation_start DATETIME(3), activation_end DATETIME(3)
) RETURNS BIGINT
READS SQL DATA
SQL SECURITY DEFINER
BEGIN
  DECLARE zone_name VARCHAR(100);
  DECLARE local_day DATE;
  DECLARE last_day DATE;
  DECLARE work_minutes INT;
  DECLARE shift_start INT;
  DECLARE shift_end INT;
  DECLARE lunch_start INT;
  DECLARE lunch_end INT;
  DECLARE shift_seconds BIGINT;
  DECLARE lunch_seconds BIGINT;
  DECLARE total_seconds BIGINT DEFAULT 0;
  IF activation_start IS NULL OR activation_end <= activation_start THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM user_work_schedules WHERE user_id = timer_user_id)
     AND NOT EXISTS (SELECT 1 FROM user_time_off WHERE user_id = timer_user_id) THEN
    RETURN GREATEST(0, TIMESTAMPDIFF(SECOND, '1000-01-01', activation_end) - TIMESTAMPDIFF(SECOND, '1000-01-01', activation_start));
  END IF;
  SELECT COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') INTO zone_name FROM companies WHERE id = timer_company_id;
  SELECT DATE(COALESCE(
    (SELECT activation_start + INTERVAL utc_offset_minutes MINUTE FROM time_zone_offsets
      WHERE time_zone = zone_name AND starts_at <= activation_start AND ends_at > activation_start),
    CONVERT_TZ(activation_start, '+00:00', zone_name))) INTO local_day;
  SELECT DATE(COALESCE(
    (SELECT activation_end + INTERVAL utc_offset_minutes MINUTE FROM time_zone_offsets
      WHERE time_zone = zone_name AND starts_at <= activation_end AND ends_at > activation_end),
    CONVERT_TZ(activation_end, '+00:00', zone_name))) INTO last_day;
  WHILE local_day <= last_day DO
    IF NOT EXISTS (SELECT 1 FROM user_time_off WHERE user_id = timer_user_id
                   AND starts_on <= local_day AND ends_on >= local_day) THEN
      SET work_minutes = NULL;
      SET shift_start = NULL;
      SET shift_end = NULL;
      SET lunch_start = NULL;
      SET lunch_end = NULL;
      SELECT schedule.work_minutes, TIME_TO_SEC(starts_at), TIME_TO_SEC(ends_at),
             TIME_TO_SEC(lunch_starts_at), TIME_TO_SEC(lunch_ends_at)
        INTO work_minutes, shift_start, shift_end, lunch_start, lunch_end
        FROM user_work_schedules AS schedule WHERE user_id = timer_user_id
          AND weekday = ELT(WEEKDAY(local_day) + 1, 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday');
      IF work_minutes IS NULL OR work_minutes > 0 THEN
        IF shift_start IS NULL OR shift_end IS NULL THEN
          SET shift_start = 0;
          SET shift_end = 86400;
          SET lunch_start = NULL;
          SET lunch_end = NULL;
        END IF;
        SELECT COALESCE(SUM(GREATEST(0,
          TIMESTAMPDIFF(SECOND, '1000-01-01', LEAST(activation_end, zone.ends_at,
            TIMESTAMP(local_day) + INTERVAL shift_end SECOND - INTERVAL zone.utc_offset_minutes MINUTE)) -
          TIMESTAMPDIFF(SECOND, '1000-01-01', GREATEST(activation_start, zone.starts_at,
            TIMESTAMP(local_day) + INTERVAL shift_start SECOND - INTERVAL zone.utc_offset_minutes MINUTE))
        )), 0) INTO shift_seconds FROM time_zone_offsets AS zone WHERE zone.time_zone = zone_name
          AND zone.starts_at < activation_end AND zone.ends_at > activation_start;
        SET lunch_seconds = 0;
        IF lunch_start IS NOT NULL AND lunch_end IS NOT NULL THEN
          SELECT COALESCE(SUM(GREATEST(0,
            TIMESTAMPDIFF(SECOND, '1000-01-01', LEAST(activation_end, zone.ends_at,
              TIMESTAMP(local_day) + INTERVAL lunch_end SECOND - INTERVAL zone.utc_offset_minutes MINUTE)) -
            TIMESTAMPDIFF(SECOND, '1000-01-01', GREATEST(activation_start, zone.starts_at,
              TIMESTAMP(local_day) + INTERVAL lunch_start SECOND - INTERVAL zone.utc_offset_minutes MINUTE))
          )), 0) INTO lunch_seconds FROM time_zone_offsets AS zone WHERE zone.time_zone = zone_name
            AND zone.starts_at < activation_end AND zone.ends_at > activation_start;
        END IF;
        SET total_seconds = total_seconds + shift_seconds - lunch_seconds;
      END IF;
    END IF;
    SET local_day = local_day + INTERVAL 1 DAY;
  END WHILE;
  RETURN GREATEST(0, total_seconds);
END;--> statement-breakpoint

-- Updated live counting for report_tasks.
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
  -- Delivered: its last move into the done column here, else (an imported task that came in
  -- delivered) when Runrun.it closed it.
  CASE WHEN stage.time_behaviour = 'done' THEN COALESCE(
    (SELECT task.delivered_moment + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.delivered_moment AND zone.ends_at > task.delivered_moment),
    CONVERT_TZ(task.delivered_moment, '+00:00', company.time_zone)) END AS delivered_at,
  -- When work on an imported task first started in Runrun.it; empty for tasks made here.
  COALESCE(
    (SELECT task.runrunit_started_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= task.runrunit_started_at AND zone.ends_at > task.runrunit_started_at),
    CONVERT_TZ(task.runrunit_started_at, '+00:00', company.time_zone)) AS runrunit_started_at,
  -- The description as plain text (see the top of 0024_time_entries.sql), each call's arguments on the line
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
  -- The task's own estimate, in hours; empty when it has none (ongoing tasks never have one).
  CAST(task.estimate_minutes / 60 AS DECIMAL(10, 2)) AS estimate_hours,
  CASE WHEN task.is_ongoing THEN 'Sim' ELSE 'Não' END AS is_ongoing,
  -- Everyone's time on the task; a timer still running counts up to now.
  (SELECT CAST(COALESCE(SUM(CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL
         THEN counted_timer_seconds(entry.user_id, entry.company_id, entry.started_at, UTC_TIMESTAMP(3))
         ELSE entry.duration_seconds END), 0) / 3600 AS DECIMAL(10, 2))
     FROM time_entries AS entry WHERE entry.task_id = task.id) AS worked_hours,
  -- How many times it was reopened (moved out of a done stage), from the `task.reopened` events
  -- written since migration 0035; reopenings before that are not counted.
  (SELECT COUNT(*) FROM events AS reopening
     WHERE reopening.entity_id = task.id AND reopening.type = 'task.reopened') AS reopen_count,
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
    tasks.main_task_id, tasks.created_from_task_number, tasks.estimate_minutes, tasks.is_ongoing,
    tasks.runrunit_started_at,
    COALESCE(
      (SELECT MAX(moved.occurred_at) FROM events AS moved
         WHERE moved.entity_id = tasks.id AND moved.type = 'task.moved'
           AND moved.payload->>'$.toStageId' = tasks.stage_id
           AND moved.payload->>'$.fromStageId' <> tasks.stage_id),
      tasks.runrunit_closed_at) AS delivered_moment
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

-- Updated live counting for report_task_assignees.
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
  -- This person's time on the task; their timer, if running, counts up to now.
  (SELECT CAST(COALESCE(SUM(CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL
         THEN counted_timer_seconds(entry.user_id, entry.company_id, entry.started_at, UTC_TIMESTAMP(3))
         ELSE entry.duration_seconds END), 0) / 3600 AS DECIMAL(10, 2))
     FROM time_entries AS entry WHERE entry.task_id = task.id AND entry.user_id = person.id) AS worked_hours,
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
LEFT JOIN task_types AS task_type ON task_type.id = task.type_id;
--> statement-breakpoint

-- Updated live counting for report_people.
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
         THEN counted_timer_seconds(entry.user_id, entry.company_id, entry.started_at, UTC_TIMESTAMP(3))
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
      FROM companies) AS company ON company.id = person.company_id;
--> statement-breakpoint

-- Updated live counting for report_projects.
CREATE OR REPLACE VIEW `report_projects` AS
SELECT
  project.name AS project,
  client.name AS client,
  CASE WHEN project.is_closed THEN 'Sim' ELSE 'Não' END AS is_closed,
  CASE WHEN client.is_active THEN 'Sim' ELSE 'Não' END AS is_client_active,
  CASE WHEN project.is_visible_to_everyone THEN 'Visível para todos'
       ELSE 'Apenas pessoas selecionadas' END AS visibility,
  -- The people and teams chosen to see a project that is not visible to everyone, by name. Kept
  -- while it is visible to everyone, too: they count again if it is restricted once more.
  (SELECT GROUP_CONCAT(person.name ORDER BY person.name SEPARATOR ', ')
     FROM project_viewers AS viewer JOIN users AS person ON person.id = viewer.user_id
     WHERE viewer.project_id = project.id) AS chosen_people,
  (SELECT GROUP_CONCAT(team.name ORDER BY team.name SEPARATOR ', ')
     FROM project_viewer_teams AS viewer JOIN teams AS team ON team.id = viewer.team_id
     WHERE viewer.project_id = project.id) AS chosen_teams,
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
                  THEN counted_timer_seconds(entry.user_id, entry.company_id, entry.started_at, UTC_TIMESTAMP(3))
                  ELSE entry.duration_seconds END)
           FROM time_entries AS entry WHERE entry.task_id = task.id), 0) AS worked_seconds
    FROM tasks AS task JOIN board_stages AS stage ON stage.id = task.stage_id
    JOIN projects AS task_project ON task_project.id = task.project_id
    WHERE task.project_id = project.id
  ) AS work
) AS totals ON TRUE;
--> statement-breakpoint

-- Updated live counting for report_time_entries.
CREATE OR REPLACE VIEW `report_time_entries` AS
SELECT
  person.name AS person,
  person.username AS person_username,
  task.number AS task_number,
  task.title AS task_title,
  board.name AS board,
  stage.name AS stage,
  project.name AS project,
  client.name AS client,
  task_type.name AS task_type,
  -- The day the time belongs to in the company's time zone (stored so; a timer crossing midnight
  -- is split into one row per day when it stops).
  entry.worked_on AS worked_on,
  CASE entry.source
    WHEN 'timer' THEN 'Cronômetro'
    WHEN 'manual' THEN 'Ajuste manual'
    WHEN 'imported' THEN 'Importado do Runrun.it'
  END AS source,
  CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL THEN 'Sim' ELSE 'Não' END AS is_running,
  COALESCE(
    (SELECT entry.started_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= entry.started_at AND zone.ends_at > entry.started_at),
    CONVERT_TZ(entry.started_at, '+00:00', company.time_zone)) AS started_at,
  COALESCE(
    (SELECT entry.ended_at + INTERVAL zone.utc_offset_minutes MINUTE FROM time_zone_offsets AS zone
       WHERE zone.time_zone = company.time_zone AND zone.starts_at <= entry.ended_at AND zone.ends_at > entry.ended_at),
    CONVERT_TZ(entry.ended_at, '+00:00', company.time_zone)) AS ended_at,
  -- A timer still running counts up to now; manual time that removes hours is negative.
  CAST(CASE WHEN entry.source = 'timer' AND entry.ended_at IS NULL
         THEN counted_timer_seconds(entry.user_id, entry.company_id, entry.started_at, UTC_TIMESTAMP(3))
         ELSE entry.duration_seconds END / 3600 AS DECIMAL(10, 2)) AS hours,
  entry.note AS note,
  company.name AS company_name,
  entry.id AS time_entry_id,
  task.id AS task_id,
  person.id AS user_id,
  board.id AS board_id,
  stage.id AS stage_id,
  project.id AS project_id,
  client.id AS client_id,
  company.id AS company_id
FROM time_entries AS entry
JOIN tasks AS task ON task.id = entry.task_id
JOIN (SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone
      FROM companies) AS company ON company.id = entry.company_id
JOIN users AS person ON person.id = entry.user_id
JOIN boards AS board ON board.id = task.board_id
LEFT JOIN board_stages AS stage ON stage.id = entry.stage_id
LEFT JOIN projects AS project ON project.id = task.project_id
LEFT JOIN clients AS client ON client.id = project.client_id
LEFT JOIN task_types AS task_type ON task_type.id = task.type_id;
--> statement-breakpoint

-- Updated live counting for report_clients.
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
                  THEN counted_timer_seconds(entry.user_id, entry.company_id, entry.started_at, UTC_TIMESTAMP(3))
                  ELSE entry.duration_seconds END)
           FROM time_entries AS entry WHERE entry.task_id = task.id), 0) AS worked_seconds
    FROM tasks AS task JOIN board_stages AS stage ON stage.id = task.stage_id
    JOIN projects AS task_project ON task_project.id = task.project_id
    WHERE task_project.client_id = client.id
  ) AS work
) AS totals ON TRUE;
