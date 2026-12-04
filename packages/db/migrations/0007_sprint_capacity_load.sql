-- report_sprint_capacity counts only the work of each sprint's period, as the Capacidade dialog
-- does (packages/shared/src/capacity-load.ts; owner report of 2026-12-03, where delivered history
-- on a sprint board made 80 h of capacity carry 679 h). For each task assigned to the person on a
-- sprint board whose dates meet this sprint's:
-- - the time the person worked on it on the days both sprints share counts as it is;
-- - while it is open, what is left of its estimate (estimate minus all of the person's time on it,
--   never below zero) counts too, times the share of that sprint's working time that falls in
--   this one: 1 for this sprint's own board. Without working time in the other sprint, calendar
--   days decide the share.
-- Delivered, aborted and ongoing tasks therefore count only their time in the period. Boards that
-- are not sprints have no period and never count.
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
LEFT JOIN LATERAL (
  SELECT SUM(work.worked_in_period_minutes + ROUND(work.remaining_minutes * work.share)) AS allocated_minutes
  FROM (
    SELECT
      GREATEST(0, ROUND(COALESCE(SUM(entry.duration_seconds) FILTER (
        WHERE entry.worked_on >= GREATEST(other.sprint_starts_on, b.sprint_starts_on)
          AND entry.worked_on <= LEAST(other.sprint_ends_on, b.sprint_ends_on)
      ), 0) / 60.0)) AS worked_in_period_minutes,
      CASE
        WHEN stage.time_behaviour <> 'done' AND task.estimate_minutes IS NOT NULL
          THEN GREATEST(0, task.estimate_minutes - GREATEST(0, COALESCE(SUM(entry.duration_seconds), 0) / 60.0))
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
    WHERE assignee.user_id = u.id
    GROUP BY task.id, task.estimate_minutes, stage.time_behaviour, other.id, other.sprint_starts_on, other.sprint_ends_on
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
