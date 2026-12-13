-- Backups from Configurações › Backup (backups design, "Tables"; administrators only):
-- * company_backup_settings: one row per company, like company_email_settings: the schedule (week
--   days by name and a time of day in the company's time zone), how many backups the server
--   keeps (1 to 365), what goes in, and the age public key backups are encrypted with. It cannot
--   be switched on without a key, and runs on at least one day. `last_scheduled_slot_at` makes a
--   scheduled time run once. `installation_id` names the server they run on (its backups folder's
--   `.installation-id`): a database restored or copied elsewhere pauses its backups there.
-- * backup_destinations: where each finished backup is copied, S3-compatible storage or an SFTP
--   server, at most one of each kind per company (a unique index); a check keeps each row to its
--   kind's columns. `secret_encrypted` is a secret column (AES-256-GCM with RR_SECRETS_KEY, never
--   the secret itself).
-- * backup_runs: each backup, queued, running or finished, with the key it was encrypted with,
--   its file and what became of it. A unique index lets a company run one backup at a time,
--   whatever the number of workers; a check gives each status what it promises.
-- * backup_copies: each backup's copy to each destination, with its attempts. A removed
--   destination takes its copies' rows with it.
-- * events_activity_log_idx: Log de atividades (0018) also lists what administrators do with
--   backups (settings, destinations, Fazer backup agora, downloads and deletions, Ativar backups
--   neste servidor), so its index is built again with them. The worker's removal of old backups
--   (`backup.deleted` with `reason` `retention`) is left out, like its other steps (ruling R8).
-- No report_* view reads these tables, and the report reader has no grant on them: they are the
-- app's own bookkeeping, shown in the Backup tab, and the destinations hold secrets
-- (docs/database.md, "Tabelas sem visão").
-- Views: report_activity_log lists those backup events under "Configurações da empresa", with the
--   destination's or the backup file's name as `subject`. Same columns, so it is replaced in
--   place, keeping the read-only user's access.
-- Locks: the new tables are empty, so their foreign keys check no rows. `events` stays locked
--   until the migration commits, while events_activity_log_idx is rebuilt (a few seconds for each
--   million events). The app waits meanwhile, so migrate at a quiet time.
CREATE TYPE "public"."backup_destinations_kind" AS ENUM('s3', 'sftp');
--> statement-breakpoint
CREATE TYPE "public"."backup_destinations_sftp_authentication" AS ENUM('password', 'private_key');
--> statement-breakpoint
CREATE TYPE "public"."backup_runs_trigger" AS ENUM('schedule', 'manual');
--> statement-breakpoint
CREATE TYPE "public"."backup_runs_status" AS ENUM('queued', 'running', 'succeeded', 'failed');
--> statement-breakpoint
CREATE TYPE "public"."backup_runs_delete_reason" AS ENUM('by_hand', 'retention', 'not_on_this_server');
--> statement-breakpoint
CREATE TYPE "public"."backup_copies_status" AS ENUM('pending', 'succeeded', 'failed');
--> statement-breakpoint
CREATE TABLE "company_backup_settings" (
	"company_id" char(26) COLLATE "C" PRIMARY KEY NOT NULL,
	"is_enabled" boolean NOT NULL,
	"schedule_week_days" text[] COLLATE rr_ci NOT NULL,
	"schedule_time_of_day" time NOT NULL,
	"keep_backup_count" integer NOT NULL,
	"includes_database" boolean NOT NULL,
	"includes_files" boolean NOT NULL,
	"public_key" varchar(128) COLLATE rr_ci,
	"last_scheduled_slot_at" timestamp (3) with time zone,
	"installation_id" char(26) COLLATE "C",
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "company_backup_settings_week_days_check" CHECK (cardinality("company_backup_settings"."schedule_week_days") >= 1 AND "company_backup_settings"."schedule_week_days" <@ ARRAY['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']::text[] COLLATE "C"),
	CONSTRAINT "company_backup_settings_keep_backup_count_check" CHECK ("company_backup_settings"."keep_backup_count" BETWEEN 1 AND 365),
	CONSTRAINT "company_backup_settings_enabled_key_check" CHECK (NOT "company_backup_settings"."is_enabled" OR "company_backup_settings"."public_key" IS NOT NULL),
	CONSTRAINT "company_backup_settings_includes_check" CHECK ("company_backup_settings"."includes_database" OR "company_backup_settings"."includes_files")
);
--> statement-breakpoint
ALTER TABLE "company_backup_settings" ADD CONSTRAINT "company_backup_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "backup_destinations" (
	"id" char(26) COLLATE "C" PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE "C" NOT NULL,
	"kind" "backup_destinations_kind" NOT NULL,
	"name" varchar(100) COLLATE rr_ci NOT NULL,
	"is_enabled" boolean NOT NULL,
	"s3_endpoint" varchar(2048) COLLATE rr_ci,
	"s3_region" varchar(64) COLLATE rr_ci,
	"s3_bucket" varchar(255) COLLATE rr_ci,
	"s3_prefix" varchar(1024) COLLATE rr_ci,
	"s3_access_key_id" varchar(255) COLLATE rr_ci,
	"sftp_host" varchar(255) COLLATE rr_ci,
	"sftp_port" integer,
	"sftp_username" varchar(255) COLLATE rr_ci,
	"sftp_folder" varchar(1024) COLLATE rr_ci,
	"sftp_authentication" "backup_destinations_sftp_authentication",
	"sftp_host_key_sha256" varchar(100) COLLATE rr_ci,
	"secret_encrypted" varchar(16384) COLLATE rr_ci,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "backup_destinations_kind_settings_check" CHECK (("backup_destinations"."kind" = 's3'
        AND "backup_destinations"."s3_endpoint" IS NOT NULL AND "backup_destinations"."s3_region" IS NOT NULL
        AND "backup_destinations"."s3_bucket" IS NOT NULL AND "backup_destinations"."s3_access_key_id" IS NOT NULL
        AND "backup_destinations"."sftp_host" IS NULL AND "backup_destinations"."sftp_port" IS NULL AND "backup_destinations"."sftp_username" IS NULL
        AND "backup_destinations"."sftp_folder" IS NULL AND "backup_destinations"."sftp_authentication" IS NULL
        AND "backup_destinations"."sftp_host_key_sha256" IS NULL)
      OR ("backup_destinations"."kind" = 'sftp'
        AND "backup_destinations"."sftp_host" IS NOT NULL AND "backup_destinations"."sftp_port" IS NOT NULL
        AND "backup_destinations"."sftp_username" IS NOT NULL AND "backup_destinations"."sftp_authentication" IS NOT NULL
        AND "backup_destinations"."s3_endpoint" IS NULL AND "backup_destinations"."s3_region" IS NULL AND "backup_destinations"."s3_bucket" IS NULL
        AND "backup_destinations"."s3_prefix" IS NULL AND "backup_destinations"."s3_access_key_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "backup_destinations" ADD CONSTRAINT "backup_destinations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "backup_destinations_one_per_kind_idx" ON "backup_destinations" USING btree ("company_id","kind");
--> statement-breakpoint
CREATE TABLE "backup_runs" (
	"id" char(26) COLLATE "C" PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE "C" NOT NULL,
	"trigger" "backup_runs_trigger" NOT NULL,
	"requested_by_id" char(26) COLLATE "C",
	"status" "backup_runs_status" NOT NULL,
	"lease_until" timestamp (3) with time zone,
	"started_at" timestamp (3) with time zone,
	"finished_at" timestamp (3) with time zone,
	"includes_database" boolean NOT NULL,
	"includes_files" boolean NOT NULL,
	"public_key" varchar(128) COLLATE rr_ci,
	"file_name" varchar(255) COLLATE rr_ci,
	"size_bytes" bigint,
	"sha256" varchar(64) COLLATE rr_ci,
	"error_code" varchar(64) COLLATE rr_ci,
	"error_message" varchar(500) COLLATE rr_ci,
	"deleted_at" timestamp (3) with time zone,
	"deleted_by_id" char(26) COLLATE "C",
	"delete_reason" "backup_runs_delete_reason",
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "backup_runs_status_check" CHECK (("backup_runs"."status" <> 'running'
          OR ("backup_runs"."started_at" IS NOT NULL AND "backup_runs"."lease_until" IS NOT NULL AND "backup_runs"."public_key" IS NOT NULL))
        AND ("backup_runs"."status" <> 'succeeded'
          OR ("backup_runs"."finished_at" IS NOT NULL AND "backup_runs"."file_name" IS NOT NULL
            AND "backup_runs"."size_bytes" IS NOT NULL AND "backup_runs"."sha256" IS NOT NULL))
        AND ("backup_runs"."status" <> 'failed' OR ("backup_runs"."finished_at" IS NOT NULL AND "backup_runs"."error_code" IS NOT NULL))),
	CONSTRAINT "backup_runs_deletion_check" CHECK (("backup_runs"."deleted_at" IS NULL) = ("backup_runs"."delete_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_requested_by_id_users_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "backup_runs_one_running_per_company_idx" ON "backup_runs" USING btree ("company_id") WHERE "backup_runs"."status" = 'running';
--> statement-breakpoint
CREATE INDEX "backup_runs_company_id_created_at_idx" ON "backup_runs" USING btree ("company_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE TABLE "backup_copies" (
	"run_id" char(26) COLLATE "C" NOT NULL,
	"destination_id" char(26) COLLATE "C" NOT NULL,
	"status" "backup_copies_status" NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp (3) with time zone,
	"finished_at" timestamp (3) with time zone,
	"error_code" varchar(64) COLLATE rr_ci,
	"error_message" varchar(500) COLLATE rr_ci,
	CONSTRAINT "backup_copies_run_id_destination_id_pk" PRIMARY KEY("run_id","destination_id"),
	CONSTRAINT "backup_copies_attempt_count_check" CHECK ("backup_copies"."attempt_count" >= 0),
	CONSTRAINT "backup_copies_status_check" CHECK (("backup_copies"."status" = 'pending' OR "backup_copies"."finished_at" IS NOT NULL)
        AND ("backup_copies"."status" <> 'failed' OR "backup_copies"."error_code" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "backup_copies" ADD CONSTRAINT "backup_copies_run_id_backup_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."backup_runs"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "backup_copies" ADD CONSTRAINT "backup_copies_destination_id_backup_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."backup_destinations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "backup_copies_destination_id_idx" ON "backup_copies" USING btree ("destination_id");
--> statement-breakpoint
CREATE INDEX "backup_copies_due_idx" ON "backup_copies" USING btree ("next_attempt_at") WHERE "backup_copies"."status" = 'pending';
--> statement-breakpoint
DROP INDEX "events_activity_log_idx";
--> statement-breakpoint
CREATE INDEX "events_activity_log_idx" ON "events" USING btree ("company_id","occurred_at","seq") WHERE (type IN ('user.created', 'user.profile_assigned', 'user.password_reset', 'user.password_set', 'user.deleted', 'permission_profile.created', 'permission_profile.updated', 'permission_profile.deleted', 'team.created', 'team.updated', 'team.member_added', 'team.member_removed', 'team.task_types_set', 'team.deleted', 'task.deleted', 'board.created', 'board.updated', 'board.team_added', 'board.team_removed', 'board.member_added', 'board.member_removed', 'board.deleted', 'board.stage_created', 'board.stage_removed', 'board.chain_rules_set', 'board.column_rule_created', 'board.column_rule_updated', 'board.column_rule_deleted', 'board.automation_created', 'board.automation_updated', 'board.automation_deleted', 'project.created', 'project.updated', 'client.created', 'client.updated', 'task_type.created', 'task_type.updated', 'tag.created', 'tag.updated', 'justification_reason.created', 'company.created', 'company.updated', 'company.holiday_added', 'company.holiday_updated', 'company.holiday_removed', 'company.email_settings_saved', 'backup.settings_saved', 'backup.destination_saved', 'backup.destination_removed', 'backup.requested', 'backup.downloaded', 'backup.installation_adopted', 'webhook.created', 'webhook.updated', 'api_token.created', 'api_token.revoked', 'user.api_credentials_created', 'user.api_credentials_regenerated', 'custom_report.created', 'custom_report.updated', 'custom_report.deleted', 'user.imported', 'team.imported', 'client.imported', 'project.imported', 'board.imported', 'board.stage_imported', 'task_type.imported') OR (type = 'user.updated' AND (payload -> 'after') ?| ARRAY['name', 'username', 'email', 'isActive']) OR (type = 'board.stage_updated' AND (payload -> 'after') ?| ARRAY['name', 'timeBehaviour', 'isAborted', 'isOrganizedAutomatically']) OR (type = 'justification_reason.updated' AND (payload -> 'after') ?| ARRAY['name', 'isArchived']) OR (type = 'backup.deleted' AND COALESCE(payload ->> 'reason', '') NOT IN ('retention')));
--> statement-breakpoint
-- As 0020 made it, with what administrators do with backups.
CREATE OR REPLACE VIEW "report_activity_log" AS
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
    WHEN e.type IN ('justification_reason.created') THEN 'Criação de motivo de justificativa'
    WHEN e.type IN ('justification_reason.updated') THEN 'Alteração de motivo de justificativa'
    WHEN e.type IN ('company.created', 'company.updated', 'company.holiday_added', 'company.holiday_updated', 'company.holiday_removed', 'company.email_settings_saved', 'backup.settings_saved', 'backup.destination_saved', 'backup.destination_removed', 'backup.requested', 'backup.deleted', 'backup.downloaded', 'backup.installation_adopted') THEN 'Configurações da empresa'
    WHEN e.type IN ('webhook.created', 'webhook.updated', 'api_token.created', 'api_token.revoked', 'user.api_credentials_created', 'user.api_credentials_regenerated') THEN 'Integrações'
    WHEN e.type IN ('custom_report.created', 'custom_report.updated', 'custom_report.deleted') THEN 'Relatórios personalizados'
    WHEN e.type IN ('user.imported', 'team.imported', 'client.imported', 'project.imported', 'board.imported', 'board.stage_imported', 'task_type.imported') THEN 'Importação do Runrun.it'
  END AS action,
  -- What it was about: the person, team, board, project… by the name it has now, or the name the
  -- event kept when it is gone; a deleted task as Runrun.it wrote it, "#64246 - título".
  CASE
    -- A backup destination by the name it had then; a backup by its file's name.
    WHEN e.type IN ('backup.destination_saved', 'backup.destination_removed', 'backup.deleted', 'backup.downloaded') THEN COALESCE(e.payload ->> 'name', e.payload #>> '{before,name}', e.payload ->> 'fileName')
    WHEN e.type = 'task.deleted' THEN '#' || (e.payload ->> 'number') || COALESCE(' - ' || (e.payload #>> '{snapshot,title}'), '')
    ELSE COALESCE(
      named_user.name,
      named_team.name,
      named_board.name,
      named_project.name,
      named_client.name,
      named_task_type.name,
      named_tag.name,
      named_justification_reason.name,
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
LEFT JOIN justification_reasons AS named_justification_reason ON e.entity_type = 'justification_reason' AND named_justification_reason.id = e.entity_id
LEFT JOIN permission_profiles AS named_permission_profile ON e.entity_type = 'permission_profile' AND named_permission_profile.id = e.entity_id
LEFT JOIN webhooks AS named_webhook ON e.entity_type = 'webhook' AND named_webhook.id = e.entity_id
LEFT JOIN api_tokens AS named_api_token ON e.entity_type = 'api_token' AND named_api_token.id = e.entity_id
LEFT JOIN custom_reports AS named_custom_report ON e.entity_type = 'custom_report' AND named_custom_report.id = e.entity_id
LEFT JOIN companies AS named_company ON e.entity_type = 'company' AND named_company.id = e.entity_id
WHERE (e.type IN ('user.created', 'user.profile_assigned', 'user.password_reset', 'user.password_set', 'user.deleted', 'permission_profile.created', 'permission_profile.updated', 'permission_profile.deleted', 'team.created', 'team.updated', 'team.member_added', 'team.member_removed', 'team.task_types_set', 'team.deleted', 'task.deleted', 'board.created', 'board.updated', 'board.team_added', 'board.team_removed', 'board.member_added', 'board.member_removed', 'board.deleted', 'board.stage_created', 'board.stage_removed', 'board.chain_rules_set', 'board.column_rule_created', 'board.column_rule_updated', 'board.column_rule_deleted', 'board.automation_created', 'board.automation_updated', 'board.automation_deleted', 'project.created', 'project.updated', 'client.created', 'client.updated', 'task_type.created', 'task_type.updated', 'tag.created', 'tag.updated', 'justification_reason.created', 'company.created', 'company.updated', 'company.holiday_added', 'company.holiday_updated', 'company.holiday_removed', 'company.email_settings_saved', 'backup.settings_saved', 'backup.destination_saved', 'backup.destination_removed', 'backup.requested', 'backup.downloaded', 'backup.installation_adopted', 'webhook.created', 'webhook.updated', 'api_token.created', 'api_token.revoked', 'user.api_credentials_created', 'user.api_credentials_regenerated', 'custom_report.created', 'custom_report.updated', 'custom_report.deleted', 'user.imported', 'team.imported', 'client.imported', 'project.imported', 'board.imported', 'board.stage_imported', 'task_type.imported') OR (e.type = 'user.updated' AND (e.payload -> 'after') ?| ARRAY['name', 'username', 'email', 'isActive']) OR (e.type = 'board.stage_updated' AND (e.payload -> 'after') ?| ARRAY['name', 'timeBehaviour', 'isAborted', 'isOrganizedAutomatically']) OR (e.type = 'justification_reason.updated' AND (e.payload -> 'after') ?| ARRAY['name', 'isArchived']) OR (e.type = 'backup.deleted' AND COALESCE(e.payload ->> 'reason', '') NOT IN ('retention')));
