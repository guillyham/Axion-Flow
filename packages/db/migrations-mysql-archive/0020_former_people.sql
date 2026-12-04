-- Former people (importer, former-people.ts): Runrun.it users deactivated there before the import
-- come in inactive, for the tasks and comments they left behind. `report_people` says who they
-- are, so a spreadsheet can tell them from people deactivated here. Same view as 0019 plus
-- `is_former_user`.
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
  person.locale AS language,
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
