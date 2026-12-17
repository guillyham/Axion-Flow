-- Running timers in the hours of a day and of a sprint (bug 2026-12-17; owner: "we are only
-- considering tasks that have been paused to count time"). A running timer's entry keeps the day
-- it was started on and 0 seconds until it stops:
-- - report_daily_hours put all of a timer left running overnight on the day it was started, so
--   today had no hours; each day now has its own part, as pausing the timer would save it;
-- - report_sprint_capacity left running timers out; it counts them up to now, as Capacidade does.
-- Views only, with the same columns: no table changes.
CREATE OR REPLACE VIEW "report_daily_hours" AS
WITH person AS (
  SELECT
    u.id,
    u.name,
    u.username,
    u.is_active,
    u.company_id,
    company.name AS company_name,
    company.time_zone,
    LEAST((u.created_at AT TIME ZONE company.time_zone)::date, logged.first_day) AS first_day,
    CASE
      WHEN u.is_active THEN (CURRENT_TIMESTAMP AT TIME ZONE company.time_zone)::date
      ELSE LEAST(
        COALESCE(logged.last_day, (u.created_at AT TIME ZONE company.time_zone)::date),
        (CURRENT_TIMESTAMP AT TIME ZONE company.time_zone)::date
      )
    END AS last_day
  FROM users AS u
  JOIN (
    SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
  ) AS company ON company.id = u.company_id
  CROSS JOIN LATERAL (
    SELECT MIN(entry.worked_on) AS first_day, MAX(entry.worked_on) AS last_day
    FROM time_entries AS entry
    WHERE entry.user_id = u.id
  ) AS logged
  WHERE NOT u.is_bot
),
person_day AS (
  SELECT
    person.*,
    series.day::date AS worked_on,
    schedule.weekday,
    schedule.work_hours AS scheduled_hours,
    time_off.is_time_off IS NOT NULL AS is_time_off,
    time_off.note AS time_off_note,
    holiday.name AS holiday,
    COALESCE(logged_day.seconds, 0) + CASE
      WHEN timer.id IS NULL THEN 0
      ELSE counted_timer_seconds(
        timer.user_id,
        timer.company_id,
        GREATEST(timer.started_at, series.day AT TIME ZONE person.time_zone),
        LEAST(CURRENT_TIMESTAMP, (series.day + interval '1 day') AT TIME ZONE person.time_zone)
      )
    END AS worked_seconds,
    CASE
      WHEN explanation.reason IS NULL THEN explanation.details
      WHEN explanation.details = '' THEN explanation.reason
      ELSE explanation.reason || ': ' || explanation.details
    END AS justification
  FROM person
  CROSS JOIN LATERAL generate_series(
    person.first_day::timestamp, person.last_day::timestamp, interval '1 day'
  ) AS series(day)
  -- The person's hours for that weekday, the default schedule when they have none.
  JOIN report_work_schedules AS schedule
    ON schedule.user_id = person.id
    AND schedule.weekday_number = extract(isodow FROM series.day)::integer
  LEFT JOIN LATERAL (
    SELECT true AS is_time_off, period.note
    FROM user_time_off AS period
    WHERE period.user_id = person.id
      AND period.starts_on <= series.day::date
      AND period.ends_on >= series.day::date
    ORDER BY period.starts_on
    LIMIT 1
  ) AS time_off ON true
  LEFT JOIN LATERAL (
    SELECT h.name
    FROM holidays AS h
    WHERE h.company_id = person.company_id
      AND (h.user_id IS NULL OR h.user_id = person.id)
      AND (
        (NOT h.is_annual AND h.holiday_on = series.day::date)
        OR (h.is_annual AND to_char(h.holiday_on, 'MM-DD') = to_char(series.day, 'MM-DD'))
      )
    ORDER BY h.name
    LIMIT 1
  ) AS holiday ON true
  LEFT JOIN LATERAL (
    SELECT SUM(entry.duration_seconds) AS seconds
    FROM time_entries AS entry
    WHERE entry.user_id = person.id
      AND entry.worked_on = series.day::date
      AND entry.running_user_id IS NULL
  ) AS logged_day ON true
  -- The person's running timer, one at most: each day has the part it ran on that day.
  LEFT JOIN time_entries AS timer
    ON timer.running_user_id = person.id AND timer.worked_on <= series.day::date
  LEFT JOIN time_day_justifications AS explanation
    ON explanation.user_id = person.id AND explanation.worked_on = series.day::date
),
day_hours AS (
  SELECT
    person_day.*,
    CASE
      WHEN is_time_off THEN 'Férias'
      WHEN holiday IS NOT NULL THEN 'Feriado'
      WHEN scheduled_hours = 0 THEN 'Sem jornada'
      ELSE 'Dia de trabalho'
    END AS day_type,
    CASE
      WHEN is_time_off OR holiday IS NOT NULL THEN 0
      ELSE scheduled_hours
    END::numeric(5, 2) AS required_hours,
    (worked_seconds / 3600.0)::numeric(7, 2) AS worked_hours
  FROM person_day
)
SELECT
  name AS person,
  username AS person_username,
  worked_on,
  weekday,
  day_type,
  scheduled_hours,
  required_hours,
  worked_hours,
  GREATEST(0, required_hours - worked_hours)::numeric(7, 2) AS missing_hours,
  CASE WHEN worked_hours >= required_hours THEN 'Sim' ELSE 'Não' END AS is_requirement_met,
  time_off_note,
  holiday,
  justification,
  CASE WHEN is_active THEN 'Sim' ELSE 'Não' END AS is_active_person,
  company_name,
  id AS user_id,
  company_id
FROM day_hours;
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_sprint_capacity" AS
SELECT
  b.name AS board,
  u.name AS person,
  b.sprint_starts_on,
  b.sprint_ends_on,
  capacity.minutes::double precision / 60.0 AS capacity_hours,
  COALESCE(allocation.allocated_minutes, 0)::double precision / 60.0 AS allocated_hours,
  (capacity.minutes - COALESCE(allocation.allocated_minutes, 0))::double precision / 60.0 AS free_hours,
  b.id AS board_id,
  u.id AS user_id,
  b.company_id
FROM boards AS b
JOIN sprint_participants AS participants
  ON participants.board_id = b.id AND participants.company_id = b.company_id
JOIN users AS u
  ON u.id = participants.user_id AND u.company_id = b.company_id AND u.is_active AND NOT u.is_bot
CROSS JOIN LATERAL (
  SELECT sprint_capacity_minutes(u.id, b.company_id, b.sprint_starts_on, b.sprint_ends_on) AS minutes
) AS capacity
CROSS JOIN LATERAL (
  SELECT COALESCE(NULLIF(company.timezone, ''), 'America/Sao_Paulo') AS name
  FROM companies AS company
  WHERE company.id = b.company_id
) AS zone
LEFT JOIN LATERAL (
  SELECT SUM(work.worked_in_period_minutes + ROUND(work.remaining_minutes * work.share)) AS allocated_minutes
  FROM (
    SELECT
      GREATEST(0, ROUND((COALESCE(SUM(entry.duration_seconds) FILTER (
        WHERE entry.worked_on >= GREATEST(other.sprint_starts_on, b.sprint_starts_on)
          AND entry.worked_on <= LEAST(other.sprint_ends_on, b.sprint_ends_on)
      ), 0) + CASE WHEN timer.started_at IS NULL THEN 0 ELSE counted_timer_seconds(
        u.id,
        b.company_id,
        GREATEST(
          timer.started_at,
          GREATEST(other.sprint_starts_on, b.sprint_starts_on)::timestamp AT TIME ZONE zone.name
        ),
        LEAST(
          CURRENT_TIMESTAMP,
          (LEAST(other.sprint_ends_on, b.sprint_ends_on) + 1)::timestamp AT TIME ZONE zone.name
        )
      ) END) / 60.0)) AS worked_in_period_minutes,
      CASE
        WHEN stage.time_behaviour <> 'done' AND task.estimate_minutes IS NOT NULL
          THEN GREATEST(0, task.estimate_minutes - GREATEST(0, (
            COALESCE(SUM(entry.duration_seconds), 0)
            + counted_timer_seconds(u.id, b.company_id, timer.started_at, CURRENT_TIMESTAMP)
          ) / 60.0))
        ELSE 0
      END AS remaining_minutes,
      CASE
        WHEN sprint_capacity_minutes(u.id, b.company_id, other.sprint_starts_on, other.sprint_ends_on) > 0
          THEN sprint_capacity_minutes(
              u.id,
              b.company_id,
              GREATEST(other.sprint_starts_on, b.sprint_starts_on),
              LEAST(other.sprint_ends_on, b.sprint_ends_on)
            )::numeric
            / sprint_capacity_minutes(u.id, b.company_id, other.sprint_starts_on, other.sprint_ends_on)
        ELSE (LEAST(other.sprint_ends_on, b.sprint_ends_on) - GREATEST(other.sprint_starts_on, b.sprint_starts_on) + 1)::numeric
          / (other.sprint_ends_on - other.sprint_starts_on + 1)
      END AS share
    FROM task_assignees AS assignee
    JOIN tasks AS task ON task.id = assignee.task_id
    JOIN boards AS other
      ON other.id = task.board_id
      AND other.is_sprint
      AND other.sprint_starts_on <= b.sprint_ends_on
      AND other.sprint_ends_on >= b.sprint_starts_on
    JOIN board_stages AS stage ON stage.id = task.stage_id
    LEFT JOIN time_entries AS entry ON entry.task_id = task.id AND entry.user_id = assignee.user_id
    -- The person's running timer, one at most: its entry adds 0 seconds until it stops.
    LEFT JOIN time_entries AS timer
      ON timer.running_user_id = assignee.user_id AND timer.task_id = task.id
    WHERE assignee.user_id = u.id
    GROUP BY timer.started_at, task.id, task.estimate_minutes, stage.time_behaviour, other.id, other.sprint_starts_on, other.sprint_ends_on
  ) AS work
) AS allocation ON true
WHERE (
    u.role = 'admin'
    OR EXISTS (
      SELECT 1 FROM board_members AS m
      WHERE m.board_id = b.id AND m.user_id = u.id AND m.company_id = b.company_id
    )
    OR (
      u.role IN ('manager', 'member')
      AND EXISTS (
        SELECT 1 FROM board_teams AS bt
        JOIN team_members AS tm ON tm.team_id = bt.team_id
        WHERE bt.board_id = b.id AND tm.user_id = u.id
          AND bt.company_id = b.company_id AND tm.company_id = b.company_id
      )
    )
  )
  AND b.is_sprint AND b.sprint_starts_on IS NOT NULL AND b.sprint_ends_on IS NOT NULL;
