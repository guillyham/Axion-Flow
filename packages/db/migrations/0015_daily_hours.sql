-- Horas do dia (owner request 2026-12-10: "férias has to count as time requirement met and inform
-- 'férias', so we don't mess up the spreadsheets nor the users' time data"). No view compared a
-- day's hours with what the day asked for, so a spreadsheet joining report_work_schedules with
-- report_time_entries read a vacation as a day of hours missing. report_daily_hours does it once,
-- the way the app counts (Eu › Tempo, Relatórios › Horas Úteis): a day of the person's time off
-- asks for no hours and says "Férias", so nothing is missing; a holiday asks for none and says
-- "Feriado"; the hours logged on either stay as they are. A holiday inside the time off is still
-- the person's Férias, and names the holiday. View only: no table changes.
--
-- One row per person and day, from the day the person joined (or their first hours, if earlier,
-- as imported history is) to today in the company's time zone; for someone who can no longer
-- sign in, to the last day they logged hours. Integration bots have none.
CREATE VIEW "report_daily_hours" AS
WITH person AS (
  SELECT
    u.id,
    u.name,
    u.username,
    u.is_active,
    u.company_id,
    company.name AS company_name,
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
    COALESCE(logged_day.seconds, 0) AS worked_seconds,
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
  -- Counted as report_time_entries counts each entry: a running timer up to now.
  LEFT JOIN LATERAL (
    SELECT SUM(
      CASE
        WHEN entry.source::text = 'timer' AND entry.ended_at IS NULL
          THEN counted_timer_seconds(entry.user_id, entry.company_id, entry.started_at, CURRENT_TIMESTAMP)
        ELSE entry.duration_seconds
      END
    ) AS seconds
    FROM time_entries AS entry
    WHERE entry.user_id = person.id AND entry.worked_on = series.day::date
  ) AS logged_day ON true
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
