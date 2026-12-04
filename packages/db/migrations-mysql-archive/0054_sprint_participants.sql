-- Participation is opt-in and never grants board access. Existing access is intentionally not backfilled.
CREATE TABLE IF NOT EXISTS sprint_participants (
  board_id char(26) NOT NULL,
  user_id char(26) NOT NULL,
  company_id char(26) NOT NULL,
  created_at datetime(3) NOT NULL,
  CONSTRAINT sprint_participants_board_id_user_id_pk PRIMARY KEY (board_id,user_id),
  CONSTRAINT sprint_participants_board_id_boards_id_fk FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
  CONSTRAINT sprint_participants_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT sprint_participants_company_id_companies_id_fk FOREIGN KEY (company_id) REFERENCES companies(id),
  INDEX sprint_participants_user_id_idx (user_id)
);
--> statement-breakpoint
CREATE OR REPLACE VIEW report_sprint_capacity AS
SELECT b.name AS board, u.name AS person, b.sprint_starts_on, b.sprint_ends_on,
  sprint_capacity_minutes(u.id,b.company_id,b.sprint_starts_on,b.sprint_ends_on)/60.0 AS capacity_hours,
  COALESCE(allocation.allocated_minutes,0)/60.0 AS allocated_hours,
  (sprint_capacity_minutes(u.id,b.company_id,b.sprint_starts_on,b.sprint_ends_on)-COALESCE(allocation.allocated_minutes,0))/60.0 AS free_hours,
  b.id AS board_id, u.id AS user_id, b.company_id
FROM boards b JOIN sprint_participants participants ON participants.board_id=b.id AND participants.company_id=b.company_id
JOIN users u ON u.id=participants.user_id AND u.company_id=b.company_id AND u.is_active
LEFT JOIN (
  -- A task charges its full estimate to each assignee; the sprint pool itself counts it once.
  SELECT t.board_id,a.user_id,SUM(t.estimate_minutes) AS allocated_minutes
  FROM tasks t JOIN board_stages s ON s.id=t.stage_id JOIN task_assignees a ON a.task_id=t.id
  WHERE NOT s.is_aborted GROUP BY t.board_id,a.user_id
) allocation ON allocation.board_id=b.id AND allocation.user_id=u.id
WHERE (u.role='admin'
  OR EXISTS(SELECT 1 FROM board_members m WHERE m.board_id=b.id AND m.user_id=u.id AND m.company_id=b.company_id)
  OR (u.role IN ('manager','member') AND EXISTS(SELECT 1 FROM board_teams bt JOIN team_members tm ON tm.team_id=bt.team_id
    WHERE bt.board_id=b.id AND tm.user_id=u.id AND bt.company_id=b.company_id AND tm.company_id=b.company_id)))
AND b.is_sprint AND b.sprint_starts_on IS NOT NULL AND b.sprint_ends_on IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE VIEW report_sprint_participants AS
SELECT b.name AS board,u.name AS person,c.name AS company_name,
  CASE WHEN u.is_active THEN 'Sim' ELSE 'Não' END AS is_active,
  p.board_id,p.user_id,p.company_id
FROM sprint_participants p
JOIN boards b ON b.id=p.board_id AND b.company_id=p.company_id
JOIN users u ON u.id=p.user_id AND u.company_id=p.company_id
JOIN companies c ON c.id=p.company_id;
