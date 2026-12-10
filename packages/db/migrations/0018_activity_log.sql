-- Configurações › Log de atividades (owner request 2026-12-10: "we need the log, we have none up
-- to this point", like Runrun.it's "Log de atividades"). The log reads the permanent `events`
-- table and writes nothing; which events it lists is packages/shared/src/activity-log.ts, and
-- the predicate below is built from it (`isActivityLogEvent`, packages/db/src/schema/events.ts).
-- - events_activity_log_idx: the company's listed events in time order. Without it each page and
--   its total read every event of the company, task work included (291,000 in production);
--   with it they read the listed ones only (activity-log.explain.test.ts).
-- - report_activity_log: the same list for spreadsheets, one row per thing done, who did it and
--   when in the company's time zone, the Ação as the screen names it and what it was about.
CREATE INDEX "events_activity_log_idx" ON "events" USING btree ("company_id","occurred_at","seq") WHERE (type IN ('user.created', 'user.profile_assigned', 'user.password_reset', 'user.password_set', 'user.deleted', 'permission_profile.created', 'permission_profile.updated', 'permission_profile.deleted', 'team.created', 'team.updated', 'team.member_added', 'team.member_removed', 'team.task_types_set', 'team.deleted', 'task.deleted', 'board.created', 'board.updated', 'board.team_added', 'board.team_removed', 'board.member_added', 'board.member_removed', 'board.deleted', 'board.stage_created', 'board.stage_removed', 'board.chain_rules_set', 'board.column_rule_created', 'board.column_rule_updated', 'board.column_rule_deleted', 'board.automation_created', 'board.automation_updated', 'board.automation_deleted', 'project.created', 'project.updated', 'client.created', 'client.updated', 'task_type.created', 'task_type.updated', 'tag.created', 'tag.updated', 'company.created', 'company.updated', 'company.holiday_added', 'company.holiday_updated', 'company.holiday_removed', 'company.email_settings_saved', 'webhook.created', 'webhook.updated', 'api_token.created', 'api_token.revoked', 'user.api_credentials_created', 'user.api_credentials_regenerated', 'custom_report.created', 'custom_report.updated', 'custom_report.deleted', 'user.imported', 'team.imported', 'client.imported', 'project.imported', 'board.imported', 'board.stage_imported', 'task_type.imported') OR (type = 'user.updated' AND (payload -> 'after') ?| ARRAY['name', 'username', 'email', 'isActive']) OR (type = 'board.stage_updated' AND (payload -> 'after') ?| ARRAY['name', 'timeBehaviour', 'isAborted', 'isOrganizedAutomatically']));;--> statement-breakpoint
CREATE VIEW "report_activity_log" AS
SELECT
  e.occurred_at AT TIME ZONE company.time_zone AS happened_at,
  CASE e.actor_type
    WHEN 'user' THEN COALESCE(actor_person.name, '(pessoa removida)')
    WHEN 'service' THEN 'Token: ' || COALESCE(actor_token.name, e.actor_id COLLATE rr_ci)
    WHEN 'importer' THEN 'Importação do Runrun.it'
    WHEN 'rule' THEN 'Regra automática'
    WHEN 'system' THEN 'Sistema'
    ELSE e.actor_type
  END AS done_by,
  CASE
    WHEN e.type IN ('user.created') THEN 'Criação de usuário'
    WHEN e.type IN ('user.updated', 'user.profile_assigned', 'user.password_reset', 'user.password_set') THEN 'Alteração de usuário'
    WHEN e.type IN ('user.deleted') THEN 'Apagar usuário'
    WHEN e.type IN ('permission_profile.created') THEN 'Criação de perfil de permissão'
    WHEN e.type IN ('permission_profile.updated') THEN 'Alteração de perfil de permissão'
    WHEN e.type IN ('permission_profile.deleted') THEN 'Apagar perfil de permissão'
    WHEN e.type IN ('team.created') THEN 'Criação de equipe'
    WHEN e.type IN ('team.updated', 'team.member_added', 'team.member_removed', 'team.task_types_set') THEN 'Alteração de equipe'
    WHEN e.type IN ('team.deleted') THEN 'Apagar equipe'
    WHEN e.type IN ('task.deleted') THEN 'Apagar tarefa'
    WHEN e.type IN ('board.created') THEN 'Criação de quadro'
    WHEN e.type IN ('board.updated', 'board.team_added', 'board.team_removed', 'board.member_added', 'board.member_removed') THEN 'Alteração de quadro'
    WHEN e.type IN ('board.deleted') THEN 'Apagar quadro'
    WHEN e.type IN ('board.stage_created') THEN 'Criação de etapa'
    WHEN e.type IN ('board.stage_updated') THEN 'Alteração de etapa'
    WHEN e.type IN ('board.stage_removed') THEN 'Apagar etapa'
    WHEN e.type IN ('board.chain_rules_set', 'board.column_rule_created', 'board.column_rule_updated', 'board.column_rule_deleted', 'board.automation_created', 'board.automation_updated', 'board.automation_deleted') THEN 'Regras e automações'
    WHEN e.type IN ('project.created') THEN 'Criação de projeto'
    WHEN e.type IN ('project.updated') THEN 'Alteração de projeto'
    WHEN e.type IN ('client.created') THEN 'Criação de cliente'
    WHEN e.type IN ('client.updated') THEN 'Alteração de cliente'
    WHEN e.type IN ('task_type.created') THEN 'Criação de tipo de tarefa'
    WHEN e.type IN ('task_type.updated') THEN 'Alteração de tipo de tarefa'
    WHEN e.type IN ('tag.created') THEN 'Criação de tag'
    WHEN e.type IN ('tag.updated') THEN 'Alteração de tag'
    WHEN e.type IN ('company.created', 'company.updated', 'company.holiday_added', 'company.holiday_updated', 'company.holiday_removed', 'company.email_settings_saved') THEN 'Configurações da empresa'
    WHEN e.type IN ('webhook.created', 'webhook.updated', 'api_token.created', 'api_token.revoked', 'user.api_credentials_created', 'user.api_credentials_regenerated') THEN 'Integrações'
    WHEN e.type IN ('custom_report.created', 'custom_report.updated', 'custom_report.deleted') THEN 'Relatórios personalizados'
    WHEN e.type IN ('user.imported', 'team.imported', 'client.imported', 'project.imported', 'board.imported', 'board.stage_imported', 'task_type.imported') THEN 'Importação do Runrun.it'
  END AS action,
  -- What it was about: the person, team, board, project… by the name it has now, or the name the
  -- event kept when it is gone; a deleted task as Runrun.it wrote it, "#64246 - título".
  CASE
    WHEN e.type = 'task.deleted' THEN '#' || (e.payload ->> 'number') || COALESCE(' - ' || (e.payload #>> '{snapshot,title}'), '')
    ELSE COALESCE(
      named_user.name,
      named_team.name,
      named_board.name,
      named_project.name,
      named_client.name,
      named_task_type.name,
      named_tag.name,
      named_permission_profile.name,
      named_webhook.name,
      named_api_token.name,
      named_custom_report.name,
      named_company.name,
      CASE WHEN e.payload ? 'stageId' OR e.payload ? 'automationId' OR e.payload ? 'holidayId' OR e.payload ? 'ruleId' THEN NULL
        ELSE COALESCE(e.payload #>> '{after,name}', e.payload #>> '{before,name}') END
    )
  END AS subject,
  -- The stage, board rule or holiday a board's or the company's event is about, by the name the
  -- event holds.
  CASE WHEN e.payload ? 'stageId' OR e.payload ? 'automationId' OR e.payload ? 'holidayId'
    THEN COALESCE(e.payload #>> '{after,name}', e.payload #>> '{before,name}')
  END AS detail_name,
  company.name AS company_name,
  e.type AS event_type,
  e.seq AS event_sequence,
  e.id AS event_id,
  e.entity_id AS entity_id,
  e.actor_id AS actor_id,
  e.company_id AS company_id
FROM events AS e
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = e.company_id
LEFT JOIN users AS actor_person ON e.actor_type = 'user' AND actor_person.id = e.actor_id
LEFT JOIN api_tokens AS actor_token ON e.actor_type = 'service' AND actor_token.id = e.actor_id
LEFT JOIN users AS named_user ON e.entity_type = 'user' AND named_user.id = e.entity_id
LEFT JOIN teams AS named_team ON e.entity_type = 'team' AND named_team.id = e.entity_id
LEFT JOIN boards AS named_board ON e.entity_type = 'board' AND named_board.id = e.entity_id
LEFT JOIN projects AS named_project ON e.entity_type = 'project' AND named_project.id = e.entity_id
LEFT JOIN clients AS named_client ON e.entity_type = 'client' AND named_client.id = e.entity_id
LEFT JOIN task_types AS named_task_type ON e.entity_type = 'task_type' AND named_task_type.id = e.entity_id
LEFT JOIN tags AS named_tag ON e.entity_type = 'tag' AND named_tag.id = e.entity_id
LEFT JOIN permission_profiles AS named_permission_profile ON e.entity_type = 'permission_profile' AND named_permission_profile.id = e.entity_id
LEFT JOIN webhooks AS named_webhook ON e.entity_type = 'webhook' AND named_webhook.id = e.entity_id
LEFT JOIN api_tokens AS named_api_token ON e.entity_type = 'api_token' AND named_api_token.id = e.entity_id
LEFT JOIN custom_reports AS named_custom_report ON e.entity_type = 'custom_report' AND named_custom_report.id = e.entity_id
LEFT JOIN companies AS named_company ON e.entity_type = 'company' AND named_company.id = e.entity_id
WHERE (e.type IN ('user.created', 'user.profile_assigned', 'user.password_reset', 'user.password_set', 'user.deleted', 'permission_profile.created', 'permission_profile.updated', 'permission_profile.deleted', 'team.created', 'team.updated', 'team.member_added', 'team.member_removed', 'team.task_types_set', 'team.deleted', 'task.deleted', 'board.created', 'board.updated', 'board.team_added', 'board.team_removed', 'board.member_added', 'board.member_removed', 'board.deleted', 'board.stage_created', 'board.stage_removed', 'board.chain_rules_set', 'board.column_rule_created', 'board.column_rule_updated', 'board.column_rule_deleted', 'board.automation_created', 'board.automation_updated', 'board.automation_deleted', 'project.created', 'project.updated', 'client.created', 'client.updated', 'task_type.created', 'task_type.updated', 'tag.created', 'tag.updated', 'company.created', 'company.updated', 'company.holiday_added', 'company.holiday_updated', 'company.holiday_removed', 'company.email_settings_saved', 'webhook.created', 'webhook.updated', 'api_token.created', 'api_token.revoked', 'user.api_credentials_created', 'user.api_credentials_regenerated', 'custom_report.created', 'custom_report.updated', 'custom_report.deleted', 'user.imported', 'team.imported', 'client.imported', 'project.imported', 'board.imported', 'board.stage_imported', 'task_type.imported') OR (e.type = 'user.updated' AND (e.payload -> 'after') ?| ARRAY['name', 'username', 'email', 'isActive']) OR (e.type = 'board.stage_updated' AND (e.payload -> 'after') ?| ARRAY['name', 'timeBehaviour', 'isAborted', 'isOrganizedAutomatically']));
