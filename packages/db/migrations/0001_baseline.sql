-- PostgreSQL 17 provides time-zone rules; no preloaded offset rows are required.
CREATE EXTENSION IF NOT EXISTS unaccent;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE COLLATION rr_ci (provider = icu, locale = 'und-u-ks-level1', deterministic = false);
--> statement-breakpoint
CREATE FUNCTION rr_fold(value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, value)) COLLATE "C" $$;
--> statement-breakpoint
CREATE TEXT SEARCH CONFIGURATION rr_portuguese (COPY = portuguese);
ALTER TEXT SEARCH CONFIGURATION rr_portuguese ALTER MAPPING FOR hword, hword_part, word WITH unaccent, portuguese_stem;
--> statement-breakpoint

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DO $$ BEGIN EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC',current_database()); END $$;
--> statement-breakpoint

-- Native Windows test binaries lack vector; the master prompt permits PGlite vector-only tests.
-- Deployment installs vector as administrator before the baseline. Never silently fake vectors.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name='vector')
    AND NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname='vector') THEN
   CREATE EXTENSION vector;
 END IF;
END $$;

--> statement-breakpoint
CREATE TYPE "public"."api_tokens_kind" AS ENUM('personal', 'service');--> statement-breakpoint
CREATE TYPE "public"."board_stages_time_behaviour" AS ENUM('not_counting', 'counting', 'paused', 'done');--> statement-breakpoint
CREATE TYPE "public"."board_column_rules_requirement" AS ENUM('attachment_extension', 'description_text');--> statement-breakpoint
CREATE TYPE "public"."company_email_settings_smtp_security" AS ENUM('none', 'starttls', 'ssl_tls');--> statement-breakpoint
CREATE TYPE "public"."error_groups_kind" AS ENUM('server_error', 'browser_error', 'unhandled_rejection', 'render_error', 'api_failure', 'manual_report');--> statement-breakpoint
CREATE TYPE "public"."error_groups_status" AS ENUM('open', 'resolved', 'ignored');--> statement-breakpoint
CREATE TYPE "public"."webhook_deliveries_status" AS ENUM('queued', 'sending', 'succeeded', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."notifications_kind" AS ENUM('assigned', 'comment', 'mention', 'followup_pending', 'follower_added');--> statement-breakpoint
CREATE TYPE "public"."permission_profiles_built_in_role" AS ENUM('admin', 'manager', 'member', 'guest');--> statement-breakpoint
CREATE TYPE "public"."users_role" AS ENUM('admin', 'manager', 'member', 'guest');--> statement-breakpoint
CREATE TYPE "public"."time_entries_source" AS ENUM('timer', 'manual', 'imported');--> statement-breakpoint
CREATE TYPE "public"."user_work_schedules_weekday" AS ENUM('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday');--> statement-breakpoint
CREATE TABLE "api_tokens" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"kind" "api_tokens_kind" NOT NULL,
	"user_id" char(26) COLLATE rr_ci,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"token_hash" char(64) COLLATE rr_ci NOT NULL,
	"scopes" jsonb NOT NULL,
	"last_used_at" timestamp (3) with time zone,
	"revoked_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "api_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "api_tokens_kind_user_check" CHECK (("api_tokens"."kind" = 'personal') = ("api_tokens"."user_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"token_hash" char(64) COLLATE rr_ci NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"revoked_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "board_favourites" (
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"board_id" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "board_favourites_user_id_board_id_pk" PRIMARY KEY("user_id","board_id")
);
--> statement-breakpoint
CREATE TABLE "board_members" (
	"board_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"is_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "board_members_board_id_user_id_pk" PRIMARY KEY("board_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "board_stages" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"board_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"position" varchar(64) COLLATE "C" NOT NULL,
	"time_behaviour" "board_stages_time_behaviour" DEFAULT 'not_counting' NOT NULL,
	"is_fixed" boolean DEFAULT false NOT NULL,
	"is_aborted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "board_stages_board_position_unique" UNIQUE("board_id","position"),
	CONSTRAINT "board_stages_aborted_is_done_check" CHECK (not "board_stages"."is_aborted" or "board_stages"."time_behaviour" = 'done')
);
--> statement-breakpoint
CREATE TABLE "board_teams" (
	"board_id" char(26) COLLATE rr_ci NOT NULL,
	"team_id" char(26) COLLATE rr_ci NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "board_teams_board_id_team_id_pk" PRIMARY KEY("board_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "boards" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"is_locked" boolean DEFAULT false NOT NULL,
	"is_sprint" boolean DEFAULT false NOT NULL,
	"sprint_starts_on" date,
	"sprint_ends_on" date,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_chain_rules" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"board_id" char(26) COLLATE rr_ci NOT NULL,
	"trigger_type_id" char(26) COLLATE rr_ci NOT NULL,
	"position" integer NOT NULL,
	"type_id" char(26) COLLATE rr_ci NOT NULL,
	"max_duration_minutes" integer,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "board_chain_rules_step_unique" UNIQUE("board_id","trigger_type_id","position"),
	CONSTRAINT "board_chain_rules_type_unique" UNIQUE("board_id","trigger_type_id","type_id"),
	CONSTRAINT "board_chain_rules_position_check" CHECK ("board_chain_rules"."position" >= 0),
	CONSTRAINT "board_chain_rules_max_duration_check" CHECK ("board_chain_rules"."max_duration_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"code" varchar(100) COLLATE rr_ci,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"client_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"is_closed" boolean DEFAULT false NOT NULL,
	"closed_at" timestamp (3) with time zone,
	"description" text COLLATE rr_ci,
	"starts_on" date,
	"desired_due_on" date,
	"is_visible_to_everyone" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_column_rule_task_types" (
	"rule_id" char(26) COLLATE rr_ci NOT NULL,
	"task_type_id" char(26) COLLATE rr_ci NOT NULL,
	CONSTRAINT "board_column_rule_task_types_rule_id_task_type_id_pk" PRIMARY KEY("rule_id","task_type_id")
);
--> statement-breakpoint
CREATE TABLE "board_column_rules" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"board_id" char(26) COLLATE rr_ci NOT NULL,
	"stage_id" char(26) COLLATE rr_ci NOT NULL,
	"requirement" "board_column_rules_requirement" NOT NULL,
	"required_text" varchar(255) COLLATE rr_ci,
	"is_for_every_task_type" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "required_attachment_extensions" (
	"rule_id" char(26) COLLATE rr_ci NOT NULL,
	"extension" varchar(17) COLLATE rr_ci NOT NULL,
	CONSTRAINT "required_attachment_extensions_rule_id_extension_pk" PRIMARY KEY("rule_id","extension")
);
--> statement-breakpoint
CREATE TABLE "task_description_edits" (
	"task_id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"lease_id" char(36) COLLATE rr_ci NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_email_settings" (
	"company_id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"is_enabled" boolean NOT NULL,
	"smtp_host" varchar(255) COLLATE rr_ci NOT NULL,
	"smtp_port" integer NOT NULL,
	"smtp_security" "company_email_settings_smtp_security" NOT NULL,
	"smtp_username" varchar(255) COLLATE rr_ci,
	"smtp_password_encrypted" varchar(1024) COLLATE rr_ci,
	"sender_name" varchar(100) COLLATE rr_ci NOT NULL,
	"sender_address" varchar(255) COLLATE rr_ci NOT NULL,
	"reply_to_address" varchar(255) COLLATE rr_ci,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "error_group_users" (
	"group_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "error_group_users_group_id_user_id_pk" PRIMARY KEY("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "error_groups" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"fingerprint" char(64) COLLATE rr_ci NOT NULL,
	"kind" "error_groups_kind" NOT NULL,
	"message" varchar(1000) COLLATE rr_ci NOT NULL,
	"top_frame" varchar(500) COLLATE rr_ci,
	"route" varchar(1000) COLLATE rr_ci NOT NULL,
	"status" "error_groups_status" DEFAULT 'open' NOT NULL,
	"first_seen_at" timestamp (3) with time zone NOT NULL,
	"last_seen_at" timestamp (3) with time zone NOT NULL,
	"occurrence_count" integer DEFAULT 0 NOT NULL,
	"user_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "error_groups_fingerprint_unique" UNIQUE("fingerprint")
);
--> statement-breakpoint
CREATE TABLE "error_occurrences" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"group_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci,
	"occurred_at" timestamp (3) with time zone NOT NULL,
	"message" varchar(1000) COLLATE rr_ci NOT NULL,
	"stack" text COLLATE rr_ci,
	"path" varchar(1000) COLLATE rr_ci NOT NULL,
	"method" varchar(10) COLLATE rr_ci,
	"status_code" smallint,
	"request_id" varchar(100) COLLATE rr_ci,
	"user_agent" varchar(500) COLLATE rr_ci,
	"app_build" varchar(100) COLLATE rr_ci,
	"note" varchar(1000) COLLATE rr_ci,
	"created_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "events_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"type" varchar(64) COLLATE rr_ci NOT NULL,
	"entity_type" varchar(64) COLLATE rr_ci NOT NULL,
	"entity_id" char(26) COLLATE rr_ci NOT NULL,
	"actor_type" varchar(32) COLLATE rr_ci NOT NULL,
	"actor_id" varchar(64) COLLATE rr_ci NOT NULL,
	"causation_id" char(26) COLLATE rr_ci,
	"payload" jsonb NOT NULL,
	"occurred_at" timestamp (3) with time zone NOT NULL,
	"dispatched_at" timestamp (3) with time zone,
	"task_id" char(26) COLLATE rr_ci GENERATED ALWAYS AS (coalesce(payload->>'taskId', payload->'after'->>'taskId')) STORED,
	CONSTRAINT "events_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
CREATE TABLE "holidays" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci,
	"name" varchar(200) COLLATE rr_ci NOT NULL,
	"holiday_on" date NOT NULL,
	"is_annual" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attachments" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"comment_id" char(26) COLLATE rr_ci,
	"file_key" char(26) COLLATE rr_ci NOT NULL,
	"file_name" varchar(255) COLLATE rr_ci NOT NULL,
	"content_type" varchar(255) COLLATE rr_ci NOT NULL,
	"size_bytes" integer NOT NULL,
	"uploaded_by" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "attachments_size_check" CHECK ("attachments"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"timezone" varchar(64) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deleted_tasks" (
	"task_id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"number" integer NOT NULL,
	"title" varchar(500) COLLATE rr_ci NOT NULL,
	"deleted_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "deleted_tasks_company_number_unique" UNIQUE("company_id","number")
);
--> statement-breakpoint
CREATE TABLE "external_refs" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"source" varchar(64) COLLATE rr_ci NOT NULL,
	"entity_type" varchar(64) COLLATE rr_ci NOT NULL,
	"external_id" varchar(191) COLLATE rr_ci NOT NULL,
	"internal_id" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "external_refs_source_unique" UNIQUE("company_id","source","entity_type","external_id")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"kind" "notifications_kind" NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"actor_id" char(26) COLLATE rr_ci,
	"event_id" char(26) COLLATE rr_ci NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"read_at" timestamp (3) with time zone,
	CONSTRAINT "notifications_event_user_kind_unique" UNIQUE("event_id","user_id","kind")
);
--> statement-breakpoint
CREATE TABLE "permission_profile_grants" (
	"profile_id" char(26) COLLATE rr_ci NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"permission_key" varchar(64) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "permission_profile_grants_profile_id_permission_key_pk" PRIMARY KEY("profile_id","permission_key")
);
--> statement-breakpoint
CREATE TABLE "permission_profiles" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"description" varchar(500) COLLATE rr_ci DEFAULT '' NOT NULL,
	"built_in_role" "permission_profiles_built_in_role",
	"is_read_only" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "permission_profiles_company_name_unique" UNIQUE("company_id","name"),
	CONSTRAINT "permission_profiles_company_built_in_role_unique" UNIQUE("company_id","built_in_role")
);
--> statement-breakpoint
CREATE TABLE "project_viewer_teams" (
	"project_id" char(26) COLLATE rr_ci NOT NULL,
	"team_id" char(26) COLLATE rr_ci NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "project_viewer_teams_project_id_team_id_pk" PRIMARY KEY("project_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "project_viewers" (
	"project_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "project_viewers_project_id_user_id_pk" PRIMARY KEY("project_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "tags" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"color" varchar(32) COLLATE rr_ci,
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "tags_company_name_unique" UNIQUE("company_id","name")
);
--> statement-breakpoint
CREATE TABLE "task_assignees" (
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_assignees_task_id_user_id_pk" PRIMARY KEY("task_id","user_id"),
	CONSTRAINT "task_assignees_task_position_unique" UNIQUE("task_id","position"),
	CONSTRAINT "task_assignees_position_check" CHECK ("task_assignees"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "task_comments" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"author_id" char(26) COLLATE rr_ci NOT NULL,
	"body" text COLLATE rr_ci NOT NULL,
	"mentions" jsonb NOT NULL,
	"image_anchor" jsonb,
	"copy_of_comment_id" char(26) COLLATE rr_ci,
	"created_at" timestamp (3) with time zone NOT NULL,
	"edited_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "task_counters" (
	"company_id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"last_number" integer NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_counters_last_number_check" CHECK ("task_counters"."last_number" >= 0)
);
--> statement-breakpoint
CREATE TABLE "task_followers" (
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"can_edit" boolean DEFAULT false NOT NULL,
	CONSTRAINT "task_followers_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "task_followups" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"position" integer NOT NULL,
	"type_id" char(26) COLLATE rr_ci NOT NULL,
	"max_duration_minutes" integer,
	"planned_title" varchar(500) COLLATE rr_ci,
	"created_task_id" char(26) COLLATE rr_ci,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_followups_task_round_position_unique" UNIQUE("task_id","round","position"),
	CONSTRAINT "task_followups_task_round_type_unique" UNIQUE("task_id","round","type_id"),
	CONSTRAINT "task_followups_created_task_unique" UNIQUE("created_task_id"),
	CONSTRAINT "task_followups_round_check" CHECK ("task_followups"."round" >= 1),
	CONSTRAINT "task_followups_position_check" CHECK ("task_followups"."position" >= 0),
	CONSTRAINT "task_followups_max_duration_check" CHECK ("task_followups"."max_duration_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "task_tags" (
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"tag_id" char(26) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_tags_task_id_tag_id_pk" PRIMARY KEY("task_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "task_types" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"short_name" varchar(32) COLLATE rr_ci,
	"color" varchar(32) COLLATE rr_ci,
	"is_chainable" boolean DEFAULT false NOT NULL,
	"is_hidden" boolean DEFAULT false NOT NULL,
	"standard_effort_minutes" integer,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "task_types_standard_effort_check" CHECK ("task_types"."standard_effort_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"number" integer NOT NULL,
	"title" varchar(500) COLLATE rr_ci NOT NULL,
	"board_id" char(26) COLLATE rr_ci NOT NULL,
	"stage_id" char(26) COLLATE rr_ci NOT NULL,
	"project_id" char(26) COLLATE rr_ci,
	"type_id" char(26) COLLATE rr_ci,
	"position" varchar(64) COLLATE "C" NOT NULL,
	"entered_stage_at" timestamp (3) with time zone DEFAULT CURRENT_TIMESTAMP(3) NOT NULL,
	"desired_start_at" timestamp (3) with time zone,
	"desired_due_at" timestamp (3) with time zone,
	"runrunit_started_at" timestamp (3) with time zone,
	"runrunit_closed_at" timestamp (3) with time zone,
	"is_urgent" boolean DEFAULT false NOT NULL,
	"is_closed" boolean DEFAULT false NOT NULL,
	"created_by" char(26) COLLATE rr_ci,
	"description" text COLLATE rr_ci,
	"created_from_task_id" char(26) COLLATE rr_ci,
	"created_from_task_number" integer,
	"main_task_id" char(26) COLLATE rr_ci,
	"estimate_minutes" integer,
	"is_ongoing" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "tasks_company_number_unique" UNIQUE("company_id","number"),
	CONSTRAINT "tasks_stage_position_unique" UNIQUE("stage_id","position"),
	CONSTRAINT "tasks_number_check" CHECK ("tasks"."number" > 0),
	CONSTRAINT "tasks_estimate_minutes_check" CHECK ("tasks"."estimate_minutes" > 0),
	CONSTRAINT "tasks_ongoing_without_estimate_check" CHECK (NOT ("tasks"."is_ongoing" AND "tasks"."estimate_minutes" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"team_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"is_manager" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "team_members_team_id_user_id_pk" PRIMARY KEY("team_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "team_task_types" (
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"team_id" char(26) COLLATE rr_ci NOT NULL,
	"task_type_id" char(26) COLLATE rr_ci NOT NULL,
	CONSTRAINT "team_task_types_team_id_task_type_id_pk" PRIMARY KEY("team_id","task_type_id")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"is_locked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "time_day_justifications" (
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"worked_on" date NOT NULL,
	"reason" varchar(120) COLLATE rr_ci,
	"details" varchar(2000) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "time_day_justifications_user_id_worked_on_pk" PRIMARY KEY("user_id","worked_on")
);
--> statement-breakpoint
CREATE TABLE "time_entries" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"task_id" char(26) COLLATE rr_ci NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"source" time_entries_source NOT NULL,
	"started_at" timestamp (3) with time zone,
	"ended_at" timestamp (3) with time zone,
	"worked_on" date NOT NULL,
	"duration_seconds" integer NOT NULL,
	"stage_id" char(26) COLLATE rr_ci,
	"note" varchar(500) COLLATE rr_ci,
	"running_user_id" char(26) COLLATE rr_ci GENERATED ALWAYS AS ((case when source = 'timer' and ended_at is null then user_id end)) STORED,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "time_entries_running_user_unique" UNIQUE("running_user_id"),
	CONSTRAINT "time_entries_timer_has_start_check" CHECK ("time_entries"."source" <> 'timer' or "time_entries"."started_at" is not null),
	CONSTRAINT "time_entries_ended_after_start_check" CHECK ("time_entries"."ended_at" is null or "time_entries"."ended_at" >= "time_entries"."started_at"),
	CONSTRAINT "time_entries_negative_only_manual_check" CHECK ("time_entries"."duration_seconds" >= 0 or "time_entries"."source" = 'manual')
);
--> statement-breakpoint
CREATE TABLE "time_zone_offsets" (
	"time_zone" varchar(64) COLLATE rr_ci NOT NULL,
	"starts_at" timestamp (3) with time zone NOT NULL,
	"ends_at" timestamp (3) with time zone NOT NULL,
	"utc_offset_minutes" integer NOT NULL,
	CONSTRAINT "time_zone_offsets_time_zone_starts_at_pk" PRIMARY KEY("time_zone","starts_at")
);
--> statement-breakpoint
CREATE TABLE "user_api_credentials" (
	"user_id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"app_key" char(32) COLLATE rr_ci NOT NULL,
	"user_token_hash" char(64) COLLATE rr_ci NOT NULL,
	"user_token_encrypted" varchar(512) COLLATE rr_ci NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "user_api_credentials_app_key_unique" UNIQUE("app_key"),
	CONSTRAINT "user_api_credentials_user_token_hash_unique" UNIQUE("user_token_hash")
);
--> statement-breakpoint
CREATE TABLE "user_time_off" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"note" varchar(500) COLLATE rr_ci,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_work_schedules" (
	"user_id" char(26) COLLATE rr_ci NOT NULL,
	"weekday" "user_work_schedules_weekday" NOT NULL,
	"work_minutes" integer NOT NULL,
	"starts_at" time,
	"ends_at" time,
	"lunch_starts_at" time,
	"lunch_ends_at" time,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "user_work_schedules_user_id_weekday_pk" PRIMARY KEY("user_id","weekday")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"username" varchar(64) COLLATE rr_ci NOT NULL,
	"email" varchar(255) COLLATE rr_ci,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"role" "users_role" NOT NULL,
	"profile_id" char(26) COLLATE rr_ci NOT NULL,
	"password_hash" varchar(255) COLLATE rr_ci,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_bot" boolean DEFAULT false NOT NULL,
	"locale" varchar(16) COLLATE rr_ci DEFAULT 'pt-BR' NOT NULL,
	"preferences" jsonb,
	"time_zone" varchar(64) COLLATE rr_ci,
	"avatar_file_key" char(26) COLLATE rr_ci,
	"avatar_content_type" varchar(32) COLLATE rr_ci,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "users_company_email_unique" UNIQUE("company_id","email"),
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"webhook_id" char(26) COLLATE rr_ci NOT NULL,
	"event_id" char(26) COLLATE rr_ci NOT NULL,
	"status" "webhook_deliveries_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"cycle_attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp (3) with time zone NOT NULL,
	"lease_until" timestamp (3) with time zone,
	"attempt_token" char(26) COLLATE rr_ci,
	"last_status_code" integer,
	"last_error" varchar(500) COLLATE rr_ci,
	"completed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "webhook_deliveries_event_unique" UNIQUE("webhook_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "webhooks" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL,
	"name" varchar(255) COLLATE rr_ci NOT NULL,
	"url" varchar(2048) COLLATE rr_ci NOT NULL,
	"bot_user_id" char(26) COLLATE rr_ci NOT NULL,
	"event_types" jsonb NOT NULL,
	"signing_secret_encrypted" varchar(512) COLLATE rr_ci NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_favourites" ADD CONSTRAINT "board_favourites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_favourites" ADD CONSTRAINT "board_favourites_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_members" ADD CONSTRAINT "board_members_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_members" ADD CONSTRAINT "board_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_members" ADD CONSTRAINT "board_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_stages" ADD CONSTRAINT "board_stages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_stages" ADD CONSTRAINT "board_stages_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_teams" ADD CONSTRAINT "board_teams_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_teams" ADD CONSTRAINT "board_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_teams" ADD CONSTRAINT "board_teams_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boards" ADD CONSTRAINT "boards_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_chain_rules" ADD CONSTRAINT "board_chain_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_chain_rules" ADD CONSTRAINT "board_chain_rules_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_chain_rules" ADD CONSTRAINT "board_chain_rules_trigger_type_id_task_types_id_fk" FOREIGN KEY ("trigger_type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_chain_rules" ADD CONSTRAINT "board_chain_rules_type_id_task_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_column_rule_task_types" ADD CONSTRAINT "board_column_rule_task_types_rule_id_board_column_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."board_column_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_column_rule_task_types" ADD CONSTRAINT "board_column_rule_task_types_task_type_id_task_types_id_fk" FOREIGN KEY ("task_type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_column_rules" ADD CONSTRAINT "board_column_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_column_rules" ADD CONSTRAINT "board_column_rules_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_column_rules" ADD CONSTRAINT "board_column_rules_stage_id_board_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."board_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "required_attachment_extensions" ADD CONSTRAINT "required_attachment_extensions_rule_id_board_column_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."board_column_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_description_edits" ADD CONSTRAINT "task_description_edits_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_description_edits" ADD CONSTRAINT "task_description_edits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_email_settings" ADD CONSTRAINT "company_email_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_group_users" ADD CONSTRAINT "error_group_users_group_id_error_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."error_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_group_users" ADD CONSTRAINT "error_group_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_groups" ADD CONSTRAINT "error_groups_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_occurrences" ADD CONSTRAINT "error_occurrences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_occurrences" ADD CONSTRAINT "error_occurrences_group_id_error_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."error_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_occurrences" ADD CONSTRAINT "error_occurrences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_comment_id_task_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."task_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deleted_tasks" ADD CONSTRAINT "deleted_tasks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_refs" ADD CONSTRAINT "external_refs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_profile_grants" ADD CONSTRAINT "permission_profile_grants_profile_id_permission_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."permission_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_profile_grants" ADD CONSTRAINT "permission_profile_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_profiles" ADD CONSTRAINT "permission_profiles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_viewer_teams" ADD CONSTRAINT "project_viewer_teams_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_viewer_teams" ADD CONSTRAINT "project_viewer_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_viewer_teams" ADD CONSTRAINT "project_viewer_teams_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_viewers" ADD CONSTRAINT "project_viewers_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_viewers" ADD CONSTRAINT "project_viewers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_viewers" ADD CONSTRAINT "project_viewers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_copy_of_comment_id_task_comments_id_fk" FOREIGN KEY ("copy_of_comment_id") REFERENCES "public"."task_comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_counters" ADD CONSTRAINT "task_counters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followers" ADD CONSTRAINT "task_followers_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followers" ADD CONSTRAINT "task_followers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followups" ADD CONSTRAINT "task_followups_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followups" ADD CONSTRAINT "task_followups_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followups" ADD CONSTRAINT "task_followups_type_id_task_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followups" ADD CONSTRAINT "task_followups_created_task_id_tasks_id_fk" FOREIGN KEY ("created_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_tags" ADD CONSTRAINT "task_tags_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_tags" ADD CONSTRAINT "task_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_types" ADD CONSTRAINT "task_types_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_stage_id_board_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."board_stages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_type_id_task_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_from_task_id_tasks_id_fk" FOREIGN KEY ("created_from_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_main_task_id_tasks_id_fk" FOREIGN KEY ("main_task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_task_types" ADD CONSTRAINT "team_task_types_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_task_types" ADD CONSTRAINT "team_task_types_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_task_types" ADD CONSTRAINT "team_task_types_task_type_id_task_types_id_fk" FOREIGN KEY ("task_type_id") REFERENCES "public"."task_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_day_justifications" ADD CONSTRAINT "time_day_justifications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_day_justifications" ADD CONSTRAINT "time_day_justifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_stage_id_board_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."board_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_api_credentials" ADD CONSTRAINT "user_api_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_api_credentials" ADD CONSTRAINT "user_api_credentials_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_time_off" ADD CONSTRAINT "user_time_off_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_work_schedules" ADD CONSTRAINT "user_work_schedules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_profile_id_permission_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."permission_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_webhook_id_webhooks_id_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."webhooks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_bot_user_id_users_id_fk" FOREIGN KEY ("bot_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_favourites_board_id_idx" ON "board_favourites" USING btree ("board_id");--> statement-breakpoint
CREATE INDEX "board_teams_team_id_idx" ON "board_teams" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "board_column_rule_task_types_type_idx" ON "board_column_rule_task_types" USING btree ("task_type_id");--> statement-breakpoint
CREATE INDEX "board_column_rules_board_stage_idx" ON "board_column_rules" USING btree ("board_id","stage_id");--> statement-breakpoint
CREATE INDEX "error_groups_company_last_seen_idx" ON "error_groups" USING btree ("company_id","last_seen_at");--> statement-breakpoint
CREATE INDEX "error_groups_company_count_idx" ON "error_groups" USING btree ("company_id","occurrence_count");--> statement-breakpoint
CREATE INDEX "error_occurrences_group_occurred_idx" ON "error_occurrences" USING btree ("group_id","occurred_at");--> statement-breakpoint
CREATE INDEX "error_occurrences_user_occurred_idx" ON "error_occurrences" USING btree ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "events_dispatched_seq_idx" ON "events" USING btree ("dispatched_at","seq");--> statement-breakpoint
CREATE INDEX "events_entity_seq_idx" ON "events" USING btree ("entity_id","seq");--> statement-breakpoint
CREATE INDEX "events_task_seq_idx" ON "events" USING btree ("task_id","seq");--> statement-breakpoint
CREATE INDEX "holidays_company_user_day_idx" ON "holidays" USING btree ("company_id","user_id","holiday_on");--> statement-breakpoint
CREATE INDEX "attachments_task_id_idx" ON "attachments" USING btree ("task_id","id");--> statement-breakpoint
CREATE INDEX "attachments_comment_id_idx" ON "attachments" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "attachments_file_key_idx" ON "attachments" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "notifications_user_id_idx" ON "notifications" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "notifications_user_read_idx" ON "notifications" USING btree ("user_id","read_at");--> statement-breakpoint
CREATE INDEX "project_viewer_teams_team_id_idx" ON "project_viewer_teams" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "project_viewers_user_id_idx" ON "project_viewers" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "task_comments_task_id_idx" ON "task_comments" USING btree ("task_id","id");--> statement-breakpoint
CREATE INDEX "task_followers_user_id_idx" ON "task_followers" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "task_tags_tag_id_idx" ON "task_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX "tasks_board_stage_idx" ON "tasks" USING btree ("board_id","stage_id");--> statement-breakpoint
CREATE INDEX "tasks_stage_entered_idx" ON "tasks" USING btree ("stage_id","entered_stage_at","id");--> statement-breakpoint
CREATE INDEX "tasks_company_lists_idx" ON "tasks" USING btree ("company_id","board_id","stage_id","project_id","main_task_id","number","is_urgent","estimate_minutes");--> statement-breakpoint
CREATE INDEX "team_task_types_task_type_id_idx" ON "team_task_types" USING btree ("task_type_id");--> statement-breakpoint
CREATE INDEX "time_entries_task_user_idx" ON "time_entries" USING btree ("task_id","user_id");--> statement-breakpoint
CREATE INDEX "time_entries_user_worked_on_idx" ON "time_entries" USING btree ("user_id","worked_on");--> statement-breakpoint
CREATE INDEX "time_entries_worked_on_idx" ON "time_entries" USING btree ("worked_on","task_id");--> statement-breakpoint
CREATE INDEX "time_entries_task_duration_idx" ON "time_entries" USING btree ("task_id","duration_seconds");--> statement-breakpoint
CREATE INDEX "user_time_off_user_id_starts_on_idx" ON "user_time_off" USING btree ("user_id","starts_on");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due_idx" ON "webhook_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_company_hook_idx" ON "webhook_deliveries" USING btree ("company_id","webhook_id","created_at");--> statement-breakpoint
CREATE INDEX "webhooks_company_active_idx" ON "webhooks" USING btree ("company_id","is_active");
--> statement-breakpoint
CREATE INDEX "api_tokens_company_id_companies_id_fk" ON "api_tokens" ("company_id");
CREATE INDEX "api_tokens_user_id_users_id_fk" ON "api_tokens" ("user_id");
CREATE INDEX "attachments_company_id_companies_id_fk" ON "attachments" ("company_id");
CREATE INDEX "attachments_uploaded_by_users_id_fk" ON "attachments" ("uploaded_by");
CREATE INDEX "board_chain_rules_company_id_companies_id_fk" ON "board_chain_rules" ("company_id");
CREATE INDEX "board_chain_rules_trigger_type_id_task_types_id_fk" ON "board_chain_rules" ("trigger_type_id");
CREATE INDEX "board_chain_rules_type_id_task_types_id_fk" ON "board_chain_rules" ("type_id");
CREATE INDEX "board_column_rules_company_id_companies_id_fk" ON "board_column_rules" ("company_id");
CREATE INDEX "board_column_rules_stage_id_board_stages_id_fk" ON "board_column_rules" ("stage_id");
CREATE INDEX "board_members_user_id_users_id_fk" ON "board_members" ("user_id");
CREATE INDEX "board_members_company_id_companies_id_fk" ON "board_members" ("company_id");
CREATE INDEX "board_stages_company_id_companies_id_fk" ON "board_stages" ("company_id");
CREATE INDEX "board_teams_company_id_companies_id_fk" ON "board_teams" ("company_id");
CREATE INDEX "boards_company_id_companies_id_fk" ON "boards" ("company_id");
CREATE INDEX "clients_company_id_companies_id_fk" ON "clients" ("company_id");
CREATE INDEX "error_group_users_user_id_users_id_fk" ON "error_group_users" ("user_id");
CREATE INDEX "error_occurrences_company_id_companies_id_fk" ON "error_occurrences" ("company_id");
CREATE INDEX "events_company_id_companies_id_fk" ON "events" ("company_id");
CREATE INDEX "holidays_user_id_users_id_fk" ON "holidays" ("user_id");
CREATE INDEX "notifications_company_id_companies_id_fk" ON "notifications" ("company_id");
CREATE INDEX "notifications_actor_id_users_id_fk" ON "notifications" ("actor_id");
CREATE INDEX "notifications_task_id_tasks_id_fk" ON "notifications" ("task_id");
CREATE INDEX "permission_profile_grants_company_id_companies_id_fk" ON "permission_profile_grants" ("company_id");
CREATE INDEX "project_viewer_teams_company_id_companies_id_fk" ON "project_viewer_teams" ("company_id");
CREATE INDEX "project_viewers_company_id_companies_id_fk" ON "project_viewers" ("company_id");
CREATE INDEX "projects_company_id_companies_id_fk" ON "projects" ("company_id");
CREATE INDEX "projects_client_id_clients_id_fk" ON "projects" ("client_id");
CREATE INDEX "sessions_company_id_companies_id_fk" ON "sessions" ("company_id");
CREATE INDEX "sessions_user_id_users_id_fk" ON "sessions" ("user_id");
CREATE INDEX "task_assignees_user_id_users_id_fk" ON "task_assignees" ("user_id");
CREATE INDEX "task_comments_company_id_companies_id_fk" ON "task_comments" ("company_id");
CREATE INDEX "task_comments_author_id_users_id_fk" ON "task_comments" ("author_id");
CREATE INDEX "task_comments_copy_of_comment_id_task_comments_id_fk" ON "task_comments" ("copy_of_comment_id");
CREATE INDEX "task_description_edits_user_id_users_id_fk" ON "task_description_edits" ("user_id");
CREATE INDEX "task_followups_company_id_companies_id_fk" ON "task_followups" ("company_id");
CREATE INDEX "task_followups_type_id_task_types_id_fk" ON "task_followups" ("type_id");
CREATE INDEX "task_types_company_id_companies_id_fk" ON "task_types" ("company_id");
CREATE INDEX "tasks_project_id_projects_id_fk" ON "tasks" ("project_id");
CREATE INDEX "tasks_type_id_task_types_id_fk" ON "tasks" ("type_id");
CREATE INDEX "tasks_created_by_users_id_fk" ON "tasks" ("created_by");
CREATE INDEX "tasks_created_from_task_id_tasks_id_fk" ON "tasks" ("created_from_task_id");
CREATE INDEX "tasks_main_task_id_tasks_id_fk" ON "tasks" ("main_task_id");
CREATE INDEX "team_members_user_id_users_id_fk" ON "team_members" ("user_id");
CREATE INDEX "team_members_company_id_companies_id_fk" ON "team_members" ("company_id");
CREATE INDEX "team_task_types_company_id_companies_id_fk" ON "team_task_types" ("company_id");
CREATE INDEX "teams_company_id_companies_id_fk" ON "teams" ("company_id");
CREATE INDEX "time_day_justifications_company_fk" ON "time_day_justifications" ("company_id");
CREATE INDEX "time_entries_company_id_companies_id_fk" ON "time_entries" ("company_id");
CREATE INDEX "time_entries_stage_id_board_stages_id_fk" ON "time_entries" ("stage_id");
CREATE INDEX "user_api_credentials_company_id_companies_id_fk" ON "user_api_credentials" ("company_id");
CREATE INDEX "users_profile_id_permission_profiles_id_fk" ON "users" ("profile_id");
CREATE INDEX "webhook_deliveries_event_id_events_id_fk" ON "webhook_deliveries" ("event_id");
CREATE INDEX "webhooks_bot_user_id_users_id_fk" ON "webhooks" ("bot_user_id");
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN title_search tsvector GENERATED ALWAYS AS (to_tsvector('rr_portuguese'::regconfig,coalesce(title,'')) || to_tsvector('simple'::regconfig,rr_fold(coalesce(title,'')))) STORED;
ALTER TABLE tasks ADD COLUMN description_search tsvector GENERATED ALWAYS AS (to_tsvector('rr_portuguese'::regconfig,coalesce(description,'')) || to_tsvector('simple'::regconfig,rr_fold(coalesce(description,'')))) STORED;
ALTER TABLE tasks ADD COLUMN title_folded text COLLATE "C" GENERATED ALWAYS AS (rr_fold(coalesce(title,''))) STORED;
ALTER TABLE tasks ADD COLUMN description_folded text COLLATE "C" GENERATED ALWAYS AS (rr_fold(coalesce(description,''))) STORED;
CREATE INDEX tasks_title_search ON tasks USING gin(title_search);
CREATE INDEX tasks_description_search ON tasks USING gin(description_search);
CREATE INDEX tasks_title_trigram_search ON tasks USING gin(title_folded gin_trgm_ops);
CREATE INDEX tasks_description_trigram_search ON tasks USING gin(description_folded gin_trgm_ops);

--> statement-breakpoint
CREATE FUNCTION column_description_contains(description_html text, required_text text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE plain_text text COLLATE "C"; needle text COLLATE "C";
BEGIN
  IF required_text IS NULL OR btrim(required_text) = '' THEN RETURN false; END IF;
  plain_text := regexp_replace(coalesce(description_html, '') COLLATE "C", '<br[[:space:]]*/?>|</(p|div|li|ul|ol|h[1-6]|blockquote|pre|tr)>', ' ', 'gi');
  plain_text := regexp_replace(plain_text COLLATE "C", '<("[^"]*"|''[^'']*''|[^''">])*>', '', 'g');
  plain_text := replace(replace(replace(replace(replace(replace(replace(replace(plain_text, '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&#x27;', ''''), '&apos;', ''''), '&amp;', '&');
  plain_text := lower(btrim(regexp_replace(plain_text COLLATE "C", '[[:space:]]+', ' ', 'g')));
  needle := lower(btrim(regexp_replace(required_text COLLATE "C", '[[:space:]]+', ' ', 'g')));
  RETURN strpos(plain_text COLLATE "C", needle COLLATE "C") > 0;
END $$;
--> statement-breakpoint
CREATE FUNCTION rr_weekday(day date) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT (ARRAY['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])[extract(isodow from day)::integer] $$;
--> statement-breakpoint
CREATE FUNCTION sprint_capacity_minutes(capacity_user_id char(26), capacity_company_id char(26), starts_on date, ends_on date) RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE current_day date; total_minutes bigint := 0; has_schedule boolean;
BEGIN
  IF starts_on IS NULL OR ends_on IS NULL OR ends_on < starts_on THEN RETURN NULL; END IF;
  has_schedule := EXISTS(SELECT 1 FROM user_work_schedules s WHERE s.user_id=capacity_user_id);
  current_day := starts_on;
  WHILE current_day <= ends_on LOOP
    IF NOT EXISTS(SELECT 1 FROM user_time_off t WHERE t.user_id=capacity_user_id AND t.starts_on<=current_day AND t.ends_on>=current_day)
      AND NOT EXISTS(SELECT 1 FROM holidays h WHERE h.company_id=capacity_company_id AND (h.user_id IS NULL OR h.user_id=capacity_user_id)
        AND ((NOT h.is_annual AND h.holiday_on=current_day) OR (h.is_annual AND to_char(h.holiday_on,'MM-DD')=to_char(current_day,'MM-DD')))) THEN
      IF has_schedule THEN
        total_minutes := total_minutes + coalesce((SELECT greatest(0,s.work_minutes) FROM user_work_schedules s WHERE s.user_id=capacity_user_id AND s.weekday::text=rr_weekday(current_day)),0);
      ELSIF extract(isodow from current_day)<6 THEN total_minutes := total_minutes+480;
      END IF;
    END IF;
    current_day := current_day+1;
  END LOOP;
  RETURN total_minutes;
END $$;
--> statement-breakpoint
CREATE FUNCTION rr_offset_seconds(instant timestamptz, zone_name text) RETURNS integer LANGUAGE sql STABLE PARALLEL SAFE STRICT
AS $$ SELECT extract(epoch from ((instant AT TIME ZONE zone_name) - (instant AT TIME ZONE 'UTC')))::integer $$;
--> statement-breakpoint
CREATE FUNCTION rr_overlap_seconds(first_start timestamptz, first_end timestamptz, second_start timestamptz, second_end timestamptz) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
 SELECT greatest(0, floor(extract(epoch from least(first_end,second_end))) - floor(extract(epoch from greatest(first_start,second_start))))::bigint
$$;
--> statement-breakpoint
CREATE FUNCTION counted_timer_seconds(timer_user_id char(26), timer_company_id char(26), activation_start timestamptz, activation_end timestamptz) RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE zone_name text; current_day date; last_day date; work record;
  day_start timestamptz; day_end timestamptz; piece_start timestamptz; piece_end timestamptz;
  first_offset integer; last_offset integer; segment_offset integer; boundary timestamptz;
  low_ms bigint; high_ms bigint; middle_ms bigint; midnight_utc timestamptz;
  segment record; shift_start interval; shift_end interval; lunch_start interval; lunch_end interval;
  total_seconds bigint := 0;
BEGIN
  IF activation_start IS NULL OR activation_end IS NULL OR activation_end <= activation_start THEN RETURN 0; END IF;
  IF NOT EXISTS(SELECT 1 FROM user_work_schedules WHERE user_id=timer_user_id)
    AND NOT EXISTS(SELECT 1 FROM user_time_off WHERE user_id=timer_user_id)
    AND NOT EXISTS(SELECT 1 FROM holidays WHERE company_id=timer_company_id AND (user_id IS NULL OR user_id=timer_user_id))
  THEN RETURN rr_overlap_seconds(activation_start,activation_end,activation_start,activation_end); END IF;
  SELECT coalesce(nullif(timezone,''),'America/Sao_Paulo') INTO zone_name FROM companies WHERE id=timer_company_id;
  current_day := (activation_start AT TIME ZONE zone_name)::date;
  last_day := (activation_end AT TIME ZONE zone_name)::date;
  WHILE current_day <= last_day LOOP
    IF NOT EXISTS(SELECT 1 FROM user_time_off WHERE user_id=timer_user_id AND starts_on<=current_day AND ends_on>=current_day)
      AND NOT EXISTS(SELECT 1 FROM holidays WHERE company_id=timer_company_id AND (user_id IS NULL OR user_id=timer_user_id)
        AND (holiday_on=current_day OR (is_annual AND to_char(holiday_on,'MM-DD')=to_char(current_day,'MM-DD')))) THEN
      SELECT * INTO work FROM user_work_schedules WHERE user_id=timer_user_id AND weekday::text=rr_weekday(current_day);
      IF work.work_minutes IS NULL OR work.work_minutes > 0 THEN
        day_start := current_day::timestamp AT TIME ZONE zone_name;
        day_end := (current_day+1)::timestamp AT TIME ZONE zone_name;
        piece_start := greatest(activation_start,day_start); piece_end := least(activation_end,day_end);
        IF piece_start < piece_end THEN
          IF work.starts_at IS NULL OR work.ends_at IS NULL THEN
            total_seconds := total_seconds + rr_overlap_seconds(piece_start,piece_end,piece_start,piece_end);
          ELSE
            shift_start := work.starts_at - time '00:00'; shift_end := work.ends_at - time '00:00';
            lunch_start := work.lunch_starts_at - time '00:00'; lunch_end := work.lunch_ends_at - time '00:00';
            first_offset := rr_offset_seconds(piece_start,zone_name); last_offset := rr_offset_seconds(piece_end-interval '1 millisecond',zone_name);
            boundary := piece_end;
            IF first_offset <> last_offset THEN
              low_ms := floor(extract(epoch from piece_start)*1000); high_ms := floor(extract(epoch from piece_end)*1000);
              WHILE high_ms-low_ms > 1 LOOP
                middle_ms := (low_ms+high_ms)/2;
                IF rr_offset_seconds(to_timestamp(middle_ms::numeric/1000),zone_name)=first_offset THEN low_ms:=middle_ms; ELSE high_ms:=middle_ms; END IF;
              END LOOP;
              boundary := to_timestamp(high_ms::numeric/1000);
            END IF;
            midnight_utc := current_day::timestamp AT TIME ZONE 'UTC';
            FOR segment IN SELECT piece_start AS starts_at,boundary AS ends_at,first_offset AS offset_seconds
              UNION ALL SELECT boundary,piece_end,last_offset WHERE boundary < piece_end LOOP
              segment_offset := segment.offset_seconds;
              total_seconds := total_seconds + rr_overlap_seconds(segment.starts_at,segment.ends_at,midnight_utc+shift_start-make_interval(secs=>segment_offset),midnight_utc+shift_end-make_interval(secs=>segment_offset));
              IF lunch_start IS NOT NULL AND lunch_end IS NOT NULL THEN
                total_seconds := total_seconds - rr_overlap_seconds(segment.starts_at,segment.ends_at,midnight_utc+lunch_start-make_interval(secs=>segment_offset),midnight_utc+lunch_end-make_interval(secs=>segment_offset));
              END IF;
            END LOOP;
          END IF;
        END IF;
      END IF;
    END IF;
    current_day := current_day+1;
  END LOOP;
  RETURN greatest(0,total_seconds);
END $$;
--> statement-breakpoint

--> statement-breakpoint
CREATE OR REPLACE VIEW "report_board_teams" AS
SELECT
  "board"."name" AS "board",
  "team"."name" AS "team",
  "access"."created_at" AT TIME ZONE "company"."time_zone" AS "given_at",
  "company"."name" AS "company_name",
  "board"."id" AS "board_id",
  "team"."id" AS "team_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      "board_teams" AS "access"
        JOIN "boards" AS "board"
          ON (
            (
              "board"."id" = "access"."board_id"
            )
          )
    )
    JOIN "teams" AS "team"
      ON (
        (
          "team"."id" = "access"."team_id"
        )
      )
  )
  JOIN (
    SELECT
      "companies"."id" AS "id",
      "companies"."name" AS "name",
      COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
    FROM "companies"
  ) AS "company"
    ON (
      (
        "company"."id" = "access"."company_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_boards" AS
SELECT
  "board"."name" AS "board",
  (
    CASE WHEN "board"."is_sprint" THEN 'Sim' ELSE 'Não' END
  ) AS "is_sprint",
  (
    SELECT
      STRING_AGG("team"."name", ', '
      ORDER BY
        "team"."name" ASC NULLS FIRST)
    FROM (
      "board_teams" AS "access"
        JOIN "teams" AS "team"
          ON (
            (
              "team"."id" = "access"."team_id"
            )
          )
    )
    WHERE
      (
        "access"."board_id" = "board"."id"
      )
  ) AS "teams",
  (
    SELECT
      COUNT(0)
    FROM "board_teams" AS "access"
    WHERE
      (
        "access"."board_id" = "board"."id"
      )
  ) AS "team_count",
  (
    SELECT
      STRING_AGG("stage"."name", ' → '
      ORDER BY
        "stage"."position" ASC NULLS FIRST)
    FROM "board_stages" AS "stage"
    WHERE
      (
        "stage"."board_id" = "board"."id"
      )
  ) AS "stages",
  (
    SELECT
      COUNT(0)
    FROM "board_stages" AS "stage"
    WHERE
      (
        "stage"."board_id" = "board"."id"
      )
  ) AS "stage_count",
  (
    SELECT
      COUNT(0)
    FROM "tasks" AS "task"
    WHERE
      (
        "task"."board_id" = "board"."id"
      )
  ) AS "task_count",
  (
    SELECT
      COUNT(0)
    FROM (
      "tasks" AS "task"
        JOIN "board_stages" AS "stage"
          ON (
            (
              "stage"."id" = "task"."stage_id"
            )
          )
    )
    WHERE
      (
        (
          "task"."board_id" = "board"."id"
        )
        AND (
          CAST("stage"."time_behaviour" AS TEXT) <> 'done'
        )
      )
  ) AS "open_task_count",
  (
    SELECT
      COUNT(0)
    FROM "board_members" AS "member"
    WHERE
      (
        "member"."board_id" = "board"."id"
      )
  ) AS "member_count",
  (
    CASE WHEN "board"."is_locked" THEN 'Sim' ELSE 'Não' END
  ) AS "is_locked",
  "board"."sprint_starts_on" AS "sprint_starts_on",
  "board"."sprint_ends_on" AS "sprint_ends_on",
  "board"."created_at" AT TIME ZONE "company"."time_zone" AS "created_at",
  "company"."name" AS "company_name",
  "board"."id" AS "board_id",
  "company"."id" AS "company_id"
FROM (
  "boards" AS "board"
    JOIN (
      SELECT
        "companies"."id" AS "id",
        "companies"."name" AS "name",
        COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
      FROM "companies"
    ) AS "company"
      ON (
        (
          "company"."id" = "board"."company_id"
        )
      )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_clients" AS
SELECT
  "client"."name" AS "client",
  "client"."code" AS "code",
  (
    CASE WHEN "client"."is_active" THEN 'Sim' ELSE 'Não' END
  ) AS "is_active",
  (
    SELECT
      COUNT(0)
    FROM "projects" AS "project"
    WHERE
      (
        "project"."client_id" = "client"."id"
      )
  ) AS "project_count",
  (
    SELECT
      COUNT(0)
    FROM "projects" AS "project"
    WHERE
      (
        (
          "project"."client_id" = "client"."id"
        )
        AND (
          0 = CAST("project"."is_closed" AS INT)
        )
      )
  ) AS "open_project_count",
  "totals"."task_count" AS "task_count",
  (
    "totals"."task_count" - "totals"."delivered_task_count"
  ) AS "open_task_count",
  "totals"."not_assigned_task_count" AS "not_assigned_task_count",
  "totals"."queued_task_count" AS "queued_task_count",
  "totals"."working_task_count" AS "working_task_count",
  "totals"."delivered_task_count" AS "delivered_task_count",
  CAST((
    CAST((
      "totals"."delivered_task_count" * 100
    ) AS DOUBLE PRECISION) / NULLIF(NULLIF("totals"."task_count", 0), 0)
  ) AS DECIMAL(6, 1)) AS "delivered_task_percent",
  CAST((
    CAST("totals"."estimate_minutes" AS DOUBLE PRECISION) / NULLIF(60, 0)
  ) AS DECIMAL(10, 2)) AS "estimate_hours",
  CAST((
    CAST("totals"."worked_seconds" AS DOUBLE PRECISION) / NULLIF(3600, 0)
  ) AS DECIMAL(10, 2)) AS "worked_hours",
  CAST((
    CAST((
      (
        CAST("totals"."worked_seconds" AS DOUBLE PRECISION) / NULLIF(60, 0)
      ) * 100
    ) AS DOUBLE PRECISION) / NULLIF(NULLIF("totals"."estimate_minutes", 0), 0)
  ) AS DECIMAL(8, 1)) AS "worked_hours_percent",
  CAST((
    CAST("totals"."remaining_seconds" AS DOUBLE PRECISION) / NULLIF(3600, 0)
  ) AS DECIMAL(10, 2)) AS "remaining_hours",
  CAST((
    CAST((
      "totals"."worked_seconds" + "totals"."remaining_seconds"
    ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
  ) AS DECIMAL(10, 2)) AS "total_hours",
  (
    CASE
      WHEN (
        "totals"."estimated_task_count" > 0
      )
      THEN CAST((
        CAST((
          "totals"."worked_seconds" * 100
        ) AS DOUBLE PRECISION) / NULLIF(NULLIF((
          "totals"."worked_seconds" + "totals"."remaining_seconds"
        ), 0), 0)
      ) AS DECIMAL(6, 1))
    END
  ) AS "hours_percent",
  "client"."created_at" AT TIME ZONE "company"."time_zone" AS "created_at",
  "company"."name" AS "company_name",
  "client"."id" AS "client_id",
  "company"."id" AS "company_id"
FROM (
  (
    "clients" AS "client"
      JOIN (
        SELECT
          "companies"."id" AS "id",
          "companies"."name" AS "name",
          COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
        FROM "companies"
      ) AS "company"
        ON (
          (
            "company"."id" = "client"."company_id"
          )
        )
  )
  JOIN LATERAL (
    SELECT
      COUNT(0) AS "task_count",
      COUNT((
        CASE WHEN "work"."is_done" THEN 1 END
      )) AS "delivered_task_count",
      COUNT(
        (
          CASE
            WHEN (
              (
                0 = CAST("work"."is_done" AS INT)
              )
              AND (
                0 = CAST("work"."has_assignee" AS INT)
              )
            )
            THEN 1
          END
        )
      ) AS "not_assigned_task_count",
      COUNT(
        (
          CASE
            WHEN (
              (
                0 = CAST("work"."is_done" AS INT)
              )
              AND (
                0 <> CAST("work"."has_assignee" AS INT)
              )
              AND (
                CAST("work"."time_behaviour" AS TEXT) <> 'counting'
              )
            )
            THEN 1
          END
        )
      ) AS "queued_task_count",
      COUNT(
        (
          CASE
            WHEN (
              (
                0 = CAST("work"."is_done" AS INT)
              )
              AND (
                0 <> CAST("work"."has_assignee" AS INT)
              )
              AND (
                CAST("work"."time_behaviour" AS TEXT) = 'counting'
              )
            )
            THEN 1
          END
        )
      ) AS "working_task_count",
      COALESCE(SUM("work"."estimate_minutes"), 0) AS "estimate_minutes",
      COUNT("work"."estimate_minutes") AS "estimated_task_count",
      COALESCE(SUM("work"."worked_seconds"), 0) AS "worked_seconds",
      COALESCE(
        SUM(
          (
            CASE
              WHEN (
                0 = CAST("work"."is_done" AS INT)
              )
              THEN GREATEST((
                (
                  "work"."estimate_minutes" * 60
                ) - "work"."worked_seconds"
              ), 0)
            END
          )
        ),
        0
      ) AS "remaining_seconds"
    FROM (
      SELECT
        "task"."estimate_minutes" AS "estimate_minutes",
        CAST("stage"."time_behaviour" AS TEXT) AS "time_behaviour",
        (
          CAST("stage"."time_behaviour" AS TEXT) = 'done'
        ) AS "is_done",
        EXISTS(
          SELECT
            1
          FROM "task_assignees" AS "assignee"
          WHERE
            (
              "assignee"."task_id" = "task"."id"
            )
        ) AS "has_assignee",
        COALESCE(
          (
            SELECT
              SUM(
                (
                  CASE
                    WHEN (
                      (
                        CAST("entry"."source" AS TEXT) = 'timer'
                      )
                      AND (
                        "entry"."ended_at" IS NULL
                      )
                    )
                    THEN COUNTED_TIMER_SECONDS("entry"."user_id", "entry"."company_id", "entry"."started_at", CURRENT_TIMESTAMP)
                    ELSE "entry"."duration_seconds"
                  END
                )
              )
            FROM "time_entries" AS "entry"
            WHERE
              (
                "entry"."task_id" = "task"."id"
              )
          ),
          0
        ) AS "worked_seconds"
      FROM (
        (
          "tasks" AS "task"
            JOIN "board_stages" AS "stage"
              ON (
                (
                  "stage"."id" = "task"."stage_id"
                )
              )
        )
        JOIN "projects" AS "task_project"
          ON (
            (
              "task_project"."id" = "task"."project_id"
            )
          )
      )
      WHERE
        (
          "task_project"."client_id" = "client"."id"
        )
    ) AS "work"
  ) AS "totals"
    ON (
      TRUE
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_column_rules" AS
SELECT
  "board"."name" AS "board",
  "stage"."name" AS "stage",
  (
    CASE CAST("rule"."requirement" AS TEXT)
      WHEN 'attachment_extension'
      THEN 'Anexo com extensão'
      WHEN 'description_text'
      THEN 'Texto na descrição'
      ELSE CAST("rule"."requirement" AS TEXT)
    END
  ) AS "requirement",
  (
    SELECT
      STRING_AGG("required"."extension", ', '
      ORDER BY
        "required"."extension" ASC NULLS FIRST)
    FROM "required_attachment_extensions" AS "required"
    WHERE
      (
        "required"."rule_id" = "rule"."id"
      )
  ) AS "extensions",
  "rule"."required_text" AS "required_text",
  (
    CASE
      WHEN "rule"."is_for_every_task_type"
      THEN 'Todos os tipos'
      ELSE (
        SELECT
          STRING_AGG("type"."name", ', '
          ORDER BY
            "type"."name" ASC NULLS FIRST)
        FROM (
          "board_column_rule_task_types" AS "ruled"
            JOIN "task_types" AS "type"
              ON (
                (
                  "type"."id" = "ruled"."task_type_id"
                )
              )
        )
        WHERE
          (
            "ruled"."rule_id" = "rule"."id"
          )
      )
    END
  ) AS "task_types",
  "rule"."created_at" AT TIME ZONE "company"."time_zone" AS "created_at",
  "company"."name" AS "company_name",
  "rule"."id" AS "rule_id",
  "board"."id" AS "board_id",
  "stage"."id" AS "stage_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      "board_column_rules" AS "rule"
        JOIN "boards" AS "board"
          ON (
            (
              "board"."id" = "rule"."board_id"
            )
          )
    )
    JOIN "board_stages" AS "stage"
      ON (
        (
          "stage"."id" = "rule"."stage_id"
        )
      )
  )
  JOIN (
    SELECT
      "companies"."id" AS "id",
      "companies"."name" AS "name",
      COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
    FROM "companies"
  ) AS "company"
    ON (
      (
        "company"."id" = "rule"."company_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_comments" AS
SELECT
  "task"."number" AS "task_number",
  "task"."title" AS "task_title",
  "author"."name" AS "author",
  "task_comment"."created_at" AT TIME ZONE "company"."time_zone" AS "written_at",
  "task_comment"."edited_at" AT TIME ZONE "company"."time_zone" AS "edited_at",
  "task_comment"."body" AS "comment_text",
  (
    CASE
      WHEN (
        NOT "task_comment"."copy_of_comment_id" IS NULL
      )
      THEN 'Sim'
      ELSE 'Não'
    END
  ) AS "is_copy",
  "company"."name" AS "company_name",
  "task_comment"."id" AS "comment_id",
  "task"."id" AS "task_id",
  "author"."id" AS "author_id",
  "company"."id" AS "company_id",
  JSONB_EXTRACT_PATH_TEXT("task_comment"."image_anchor", 'attachmentId') AS "image_attachment_id",
  (
    CAST(JSONB_EXTRACT_PATH_TEXT("task_comment"."image_anchor", 'x') AS DECIMAL(12, 6)) * 100
  ) AS "image_x_percent",
  (
    CAST(JSONB_EXTRACT_PATH_TEXT("task_comment"."image_anchor", 'y') AS DECIMAL(12, 6)) * 100
  ) AS "image_y_percent"
FROM (
  (
    (
      "task_comments" AS "task_comment"
        JOIN "tasks" AS "task"
          ON (
            (
              "task"."id" = "task_comment"."task_id"
            )
          )
    )
    JOIN (
      SELECT
        "companies"."id" AS "id",
        "companies"."name" AS "name",
        COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
      FROM "companies"
    ) AS "company"
      ON (
        (
          "company"."id" = "task_comment"."company_id"
        )
      )
  )
  JOIN "users" AS "author"
    ON (
      (
        "author"."id" = "task_comment"."author_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_errors" AS
SELECT
  "error_group"."message" AS "error_message",
  (
    CASE CAST("error_group"."kind" AS TEXT)
      WHEN 'server_error'
      THEN 'Erro no servidor'
      WHEN 'browser_error'
      THEN 'Erro no navegador'
      WHEN 'unhandled_rejection'
      THEN 'Promessa rejeitada no navegador'
      WHEN 'render_error'
      THEN 'Erro ao mostrar a tela'
      WHEN 'api_failure'
      THEN 'Falha ao chamar o servidor'
      WHEN 'manual_report'
      THEN 'Problema relatado'
    END
  ) AS "kind",
  "error_group"."route" AS "route",
  (
    CASE CAST("error_group"."status" AS TEXT)
      WHEN 'open'
      THEN 'Aberto'
      WHEN 'resolved'
      THEN 'Resolvido'
      WHEN 'ignored'
      THEN 'Ignorado'
    END
  ) AS "status",
  "error_group"."first_seen_at" AT TIME ZONE "company"."time_zone" AS "first_seen_at",
  "error_group"."last_seen_at" AT TIME ZONE "company"."time_zone" AS "last_seen_at",
  "error_group"."occurrence_count" AS "occurrence_count",
  "error_group"."user_count" AS "user_count",
  "error_group"."top_frame" AS "top_frame",
  "company"."name" AS "company_name",
  "error_group"."id" AS "error_group_id",
  "company"."id" AS "company_id"
FROM (
  "error_groups" AS "error_group"
    JOIN (
      SELECT
        "companies"."id" AS "id",
        "companies"."name" AS "name",
        COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
      FROM "companies"
    ) AS "company"
      ON (
        (
          "company"."id" = "error_group"."company_id"
        )
      )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_holidays" AS
SELECT
  COALESCE("person"."name", 'Todos os usuários') AS "person",
  "holiday"."name" AS "name",
  "holiday"."holiday_on" AS "holiday_date",
  (
    CASE WHEN "holiday"."is_annual" THEN 'Sim' ELSE 'Não' END
  ) AS "is_annual",
  "company"."name" AS "company_name",
  "holiday"."id" AS "holiday_id",
  "holiday"."user_id" AS "user_id",
  "holiday"."company_id" AS "company_id"
FROM (
  (
    "holidays" AS "holiday"
      JOIN "companies" AS "company"
        ON (
          (
            "company"."id" = "holiday"."company_id"
          )
        )
  )
  LEFT JOIN "users" AS "person"
    ON (
      (
        "person"."id" = "holiday"."user_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_people" AS
SELECT
  "person"."name" AS "name",
  "person"."username" AS "username",
  "person"."email" AS "email",
  (
    CASE CAST("person"."role" AS TEXT)
      WHEN 'admin'
      THEN 'Administrador'
      WHEN 'manager'
      THEN 'Gestor'
      WHEN 'member'
      THEN 'Membro'
      WHEN 'guest'
      THEN 'Convidado'
    END
  ) AS "role",
  "profile"."name" AS "profile",
  (
    CASE WHEN "person"."is_active" THEN 'Sim' ELSE 'Não' END
  ) AS "is_active",
  (
    CASE
      WHEN (
        (
          0 = CAST("person"."is_active" AS INT)
        )
        AND EXISTS(
          SELECT
            1
          FROM "events" AS "event"
          WHERE
            (
              (
                "event"."entity_type" = 'user'
              )
              AND (
                "event"."entity_id" = "person"."id"
              )
              AND (
                "event"."type" = 'user.imported'
              )
              AND (
                JSONB_EXTRACT_PATH_TEXT("event"."payload", 'isFormer') = 'true'
              )
            )
        )
      )
      THEN 'Sim'
      ELSE 'Não'
    END
  ) AS "is_former_user",
  (
    SELECT
      STRING_AGG("team"."name", ', '
      ORDER BY
        "team"."name" ASC NULLS FIRST)
    FROM (
      "team_members" AS "membership"
        JOIN "teams" AS "team"
          ON (
            (
              "team"."id" = "membership"."team_id"
            )
          )
    )
    WHERE
      (
        "membership"."user_id" = "person"."id"
      )
  ) AS "teams",
  (
    SELECT
      COUNT(0)
    FROM (
      (
        "task_assignees" AS "assignee"
          JOIN "tasks" AS "task"
            ON (
              (
                "task"."id" = "assignee"."task_id"
              )
            )
      )
      JOIN "board_stages" AS "stage"
        ON (
          (
            "stage"."id" = "task"."stage_id"
          )
        )
    )
    WHERE
      (
        (
          "assignee"."user_id" = "person"."id"
        )
        AND (
          CAST("stage"."time_behaviour" AS TEXT) <> 'done'
        )
      )
  ) AS "open_task_count",
  (
    SELECT
      CAST((
        CAST(COALESCE(
          SUM(
            (
              CASE
                WHEN (
                  (
                    CAST("entry"."source" AS TEXT) = 'timer'
                  )
                  AND (
                    "entry"."ended_at" IS NULL
                  )
                )
                THEN COUNTED_TIMER_SECONDS("entry"."user_id", "entry"."company_id", "entry"."started_at", CURRENT_TIMESTAMP)
                ELSE "entry"."duration_seconds"
              END
            )
          ),
          0
        ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
      ) AS DECIMAL(10, 2))
    FROM "time_entries" AS "entry"
    WHERE
      (
        "entry"."user_id" = "person"."id"
      )
  ) AS "worked_hours",
  (
    CASE WHEN "person"."is_bot" THEN 'Sim' ELSE 'Não' END
  ) AS "is_bot",
  "person"."locale" AS "language",
  COALESCE("person"."time_zone", "company"."time_zone") AS "time_zone",
  (
    CASE WHEN (
      NOT "person"."avatar_file_key" IS NULL
    ) THEN 'Sim' ELSE 'Não' END
  ) AS "has_photo",
  "person"."created_at" AT TIME ZONE "company"."time_zone" AS "created_at",
  "company"."name" AS "company_name",
  "person"."id" AS "user_id",
  "company"."id" AS "company_id"
FROM (
  (
    "users" AS "person"
      JOIN "permission_profiles" AS "profile"
        ON (
          (
            "profile"."id" = "person"."profile_id"
          )
        )
  )
  JOIN (
    SELECT
      "companies"."id" AS "id",
      "companies"."name" AS "name",
      COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
    FROM "companies"
  ) AS "company"
    ON (
      (
        "company"."id" = "person"."company_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_permission_profiles" AS
SELECT
  "profile"."name" AS "profile",
  "profile"."description" AS "description",
  (
    CASE CAST("profile"."built_in_role" AS TEXT)
      WHEN 'admin'
      THEN 'Administrador'
      WHEN 'manager'
      THEN 'Gestor'
      WHEN 'member'
      THEN 'Membro'
      WHEN 'guest'
      THEN 'Convidado'
      ELSE NULL
    END
  ) AS "built_in_for_role",
  (
    CASE
      WHEN (
        CAST("profile"."built_in_role" AS TEXT) IS NULL
      )
      THEN 'Não'
      ELSE 'Sim'
    END
  ) AS "is_built_in",
  (
    SELECT
      COUNT(0)
    FROM "users" AS "person"
    WHERE
      (
        (
          "person"."profile_id" = "profile"."id"
        )
        AND (
          0 = CAST("person"."is_bot" AS INT)
        )
      )
  ) AS "people_count",
  (
    SELECT
      STRING_AGG("person"."name", ', '
      ORDER BY
        "person"."name" ASC NULLS FIRST)
    FROM "users" AS "person"
    WHERE
      (
        (
          "person"."profile_id" = "profile"."id"
        )
        AND (
          0 = CAST("person"."is_bot" AS INT)
        )
      )
  ) AS "people",
  (
    CASE
      WHEN (
        CAST("profile"."built_in_role" AS TEXT) = 'admin'
      )
      THEN 'Todas'
      ELSE (
        SELECT
          STRING_AGG(
            "grant_row"."permission_key", ', '
            ORDER BY
              "grant_row"."permission_key" ASC NULLS FIRST
          )
        FROM "permission_profile_grants" AS "grant_row"
        WHERE
          (
            "grant_row"."profile_id" = "profile"."id"
          )
      )
    END
  ) AS "permissions",
  (
    CASE WHEN "profile"."is_read_only" THEN 'Sim' ELSE 'Não' END
  ) AS "is_read_only",
  (
    SELECT
      COUNT(0)
    FROM "users" AS "person"
    WHERE
      (
        (
          "person"."profile_id" = "profile"."id"
        )
        AND (
          0 <> CAST("person"."is_bot" AS INT)
        )
      )
  ) AS "bot_count",
  "company"."name" AS "company_name",
  "profile"."id" AS "profile_id",
  "company"."id" AS "company_id"
FROM (
  "permission_profiles" AS "profile"
    JOIN "companies" AS "company"
      ON (
        (
          "company"."id" = "profile"."company_id"
        )
      )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_project_viewers" AS
SELECT
  "project"."name" AS "project",
  (
    CASE
      WHEN "project"."is_visible_to_everyone"
      THEN 'Visível para todos'
      ELSE 'Apenas pessoas selecionadas'
    END
  ) AS "visibility",
  'Pessoa' AS "chosen_kind",
  "person"."name" AS "chosen",
  "viewer"."created_at" AT TIME ZONE "company"."time_zone" AS "chosen_at",
  "company"."name" AS "company_name",
  "project"."id" AS "project_id",
  "person"."id" AS "user_id",
  CAST(NULL AS CHAR(26)) AS "team_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      "project_viewers" AS "viewer"
        JOIN "projects" AS "project"
          ON (
            (
              "project"."id" = "viewer"."project_id"
            )
          )
    )
    JOIN "users" AS "person"
      ON (
        (
          "person"."id" = "viewer"."user_id"
        )
      )
  )
  JOIN (
    SELECT
      "companies"."id" AS "id",
      "companies"."name" AS "name",
      COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
    FROM "companies"
  ) AS "company"
    ON (
      (
        "company"."id" = "project"."company_id"
      )
    )
)
UNION ALL
SELECT
  "project"."name" AS "project",
  (
    CASE
      WHEN "project"."is_visible_to_everyone"
      THEN 'Visível para todos'
      ELSE 'Apenas pessoas selecionadas'
    END
  ) AS "visibility",
  'Equipe' AS "chosen_kind",
  "team"."name" AS "chosen",
  "viewer"."created_at" AT TIME ZONE "company"."time_zone" AS "chosen_at",
  "company"."name" AS "company_name",
  "project"."id" AS "project_id",
  CAST(NULL AS CHAR(26)) AS "user_id",
  "team"."id" AS "team_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      "project_viewer_teams" AS "viewer"
        JOIN "projects" AS "project"
          ON (
            (
              "project"."id" = "viewer"."project_id"
            )
          )
    )
    JOIN "teams" AS "team"
      ON (
        (
          "team"."id" = "viewer"."team_id"
        )
      )
  )
  JOIN (
    SELECT
      "companies"."id" AS "id",
      "companies"."name" AS "name",
      COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
    FROM "companies"
  ) AS "company"
    ON (
      (
        "company"."id" = "project"."company_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_projects" AS
SELECT
  "project"."name" AS "project",
  "client"."name" AS "client",
  (
    CASE WHEN "project"."is_closed" THEN 'Sim' ELSE 'Não' END
  ) AS "is_closed",
  (
    CASE WHEN "client"."is_active" THEN 'Sim' ELSE 'Não' END
  ) AS "is_client_active",
  (
    CASE
      WHEN "project"."is_visible_to_everyone"
      THEN 'Visível para todos'
      ELSE 'Apenas pessoas selecionadas'
    END
  ) AS "visibility",
  (
    SELECT
      STRING_AGG("person"."name", ', '
      ORDER BY
        "person"."name" ASC NULLS FIRST)
    FROM (
      "project_viewers" AS "viewer"
        JOIN "users" AS "person"
          ON (
            (
              "person"."id" = "viewer"."user_id"
            )
          )
    )
    WHERE
      (
        "viewer"."project_id" = "project"."id"
      )
  ) AS "chosen_people",
  (
    SELECT
      STRING_AGG("team"."name", ', '
      ORDER BY
        "team"."name" ASC NULLS FIRST)
    FROM (
      "project_viewer_teams" AS "viewer"
        JOIN "teams" AS "team"
          ON (
            (
              "team"."id" = "viewer"."team_id"
            )
          )
    )
    WHERE
      (
        "viewer"."project_id" = "project"."id"
      )
  ) AS "chosen_teams",
  "project"."starts_on" AS "starts_on",
  "project"."desired_due_on" AS "desired_due_on",
  "project"."closed_at" AT TIME ZONE "company"."time_zone" AS "closed_at",
  (
    CASE
      WHEN (
        (
          0 = CAST("project"."is_closed" AS INT)
        )
        AND (
          "project"."desired_due_on" < "company_today"."day"
        )
      )
      THEN (
        (
          CAST(EXTRACT(epoch FROM CAST(CAST("company_today"."day" AS DATE) AS TIMESTAMP) - CAST(CAST('0001-01-01' AS DATE) AS TIMESTAMP)) / 86400 AS BIGINT) + 1
        ) - (
          CAST(EXTRACT(epoch FROM CAST(CAST("project"."desired_due_on" AS DATE) AS TIMESTAMP) - CAST(CAST('0001-01-01' AS DATE) AS TIMESTAMP)) / 86400 AS BIGINT) + 1
        )
      )
    END
  ) AS "days_late",
  "totals"."task_count" AS "task_count",
  (
    "totals"."task_count" - "totals"."delivered_task_count"
  ) AS "open_task_count",
  "totals"."not_assigned_task_count" AS "not_assigned_task_count",
  "totals"."queued_task_count" AS "queued_task_count",
  "totals"."working_task_count" AS "working_task_count",
  "totals"."delivered_task_count" AS "delivered_task_count",
  CAST((
    CAST((
      "totals"."delivered_task_count" * 100
    ) AS DOUBLE PRECISION) / NULLIF(NULLIF("totals"."task_count", 0), 0)
  ) AS DECIMAL(6, 1)) AS "delivered_task_percent",
  CAST((
    CAST("totals"."estimate_minutes" AS DOUBLE PRECISION) / NULLIF(60, 0)
  ) AS DECIMAL(10, 2)) AS "estimate_hours",
  CAST((
    CAST("totals"."worked_seconds" AS DOUBLE PRECISION) / NULLIF(3600, 0)
  ) AS DECIMAL(10, 2)) AS "worked_hours",
  CAST((
    CAST((
      (
        CAST("totals"."worked_seconds" AS DOUBLE PRECISION) / NULLIF(60, 0)
      ) * 100
    ) AS DOUBLE PRECISION) / NULLIF(NULLIF("totals"."estimate_minutes", 0), 0)
  ) AS DECIMAL(8, 1)) AS "worked_hours_percent",
  CAST((
    CAST("totals"."remaining_seconds" AS DOUBLE PRECISION) / NULLIF(3600, 0)
  ) AS DECIMAL(10, 2)) AS "remaining_hours",
  CAST((
    CAST((
      "totals"."worked_seconds" + "totals"."remaining_seconds"
    ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
  ) AS DECIMAL(10, 2)) AS "total_hours",
  (
    CASE
      WHEN (
        "totals"."estimated_task_count" > 0
      )
      THEN CAST((
        CAST((
          "totals"."worked_seconds" * 100
        ) AS DOUBLE PRECISION) / NULLIF(NULLIF((
          "totals"."worked_seconds" + "totals"."remaining_seconds"
        ), 0), 0)
      ) AS DECIMAL(6, 1))
    END
  ) AS "hours_percent",
  "project"."created_at" AT TIME ZONE "company"."time_zone" AS "created_at",
  "company"."name" AS "company_name",
  "project"."id" AS "project_id",
  "client"."id" AS "client_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      (
        "projects" AS "project"
          JOIN (
            SELECT
              "companies"."id" AS "id",
              "companies"."name" AS "name",
              COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
            FROM "companies"
          ) AS "company"
            ON (
              (
                "company"."id" = "project"."company_id"
              )
            )
      )
      JOIN "clients" AS "client"
        ON (
          (
            "client"."id" = "project"."client_id"
          )
        )
    )
    JOIN LATERAL (
      SELECT
        CAST(CURRENT_TIMESTAMP AT TIME ZONE "company"."time_zone" AS DATE) AS "day"
    ) AS "company_today"
      ON (
        TRUE
      )
  )
  JOIN LATERAL (
    SELECT
      COUNT(0) AS "task_count",
      COUNT((
        CASE WHEN "work"."is_done" THEN 1 END
      )) AS "delivered_task_count",
      COUNT(
        (
          CASE
            WHEN (
              (
                0 = CAST("work"."is_done" AS INT)
              )
              AND (
                0 = CAST("work"."has_assignee" AS INT)
              )
            )
            THEN 1
          END
        )
      ) AS "not_assigned_task_count",
      COUNT(
        (
          CASE
            WHEN (
              (
                0 = CAST("work"."is_done" AS INT)
              )
              AND (
                0 <> CAST("work"."has_assignee" AS INT)
              )
              AND (
                CAST("work"."time_behaviour" AS TEXT) <> 'counting'
              )
            )
            THEN 1
          END
        )
      ) AS "queued_task_count",
      COUNT(
        (
          CASE
            WHEN (
              (
                0 = CAST("work"."is_done" AS INT)
              )
              AND (
                0 <> CAST("work"."has_assignee" AS INT)
              )
              AND (
                CAST("work"."time_behaviour" AS TEXT) = 'counting'
              )
            )
            THEN 1
          END
        )
      ) AS "working_task_count",
      COALESCE(SUM("work"."estimate_minutes"), 0) AS "estimate_minutes",
      COUNT("work"."estimate_minutes") AS "estimated_task_count",
      COALESCE(SUM("work"."worked_seconds"), 0) AS "worked_seconds",
      COALESCE(
        SUM(
          (
            CASE
              WHEN (
                0 = CAST("work"."is_done" AS INT)
              )
              THEN GREATEST((
                (
                  "work"."estimate_minutes" * 60
                ) - "work"."worked_seconds"
              ), 0)
            END
          )
        ),
        0
      ) AS "remaining_seconds"
    FROM (
      SELECT
        "task"."estimate_minutes" AS "estimate_minutes",
        CAST("stage"."time_behaviour" AS TEXT) AS "time_behaviour",
        (
          CAST("stage"."time_behaviour" AS TEXT) = 'done'
        ) AS "is_done",
        EXISTS(
          SELECT
            1
          FROM "task_assignees" AS "assignee"
          WHERE
            (
              "assignee"."task_id" = "task"."id"
            )
        ) AS "has_assignee",
        COALESCE(
          (
            SELECT
              SUM(
                (
                  CASE
                    WHEN (
                      (
                        CAST("entry"."source" AS TEXT) = 'timer'
                      )
                      AND (
                        "entry"."ended_at" IS NULL
                      )
                    )
                    THEN COUNTED_TIMER_SECONDS("entry"."user_id", "entry"."company_id", "entry"."started_at", CURRENT_TIMESTAMP)
                    ELSE "entry"."duration_seconds"
                  END
                )
              )
            FROM "time_entries" AS "entry"
            WHERE
              (
                "entry"."task_id" = "task"."id"
              )
          ),
          0
        ) AS "worked_seconds"
      FROM (
        (
          "tasks" AS "task"
            JOIN "board_stages" AS "stage"
              ON (
                (
                  "stage"."id" = "task"."stage_id"
                )
              )
        )
        JOIN "projects" AS "task_project"
          ON (
            (
              "task_project"."id" = "task"."project_id"
            )
          )
      )
      WHERE
        (
          "task"."project_id" = "project"."id"
        )
    ) AS "work"
  ) AS "totals"
    ON (
      TRUE
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_sprint_capacity" AS
SELECT
  "b"."name" AS "board",
  "u"."name" AS "person",
  "b"."sprint_starts_on" AS "sprint_starts_on",
  "b"."sprint_ends_on" AS "sprint_ends_on",
  (
    CAST(SPRINT_CAPACITY_MINUTES("u"."id", "b"."company_id", "b"."sprint_starts_on", "b"."sprint_ends_on") AS DOUBLE PRECISION) / NULLIF(60.0, 0)
  ) AS "capacity_hours",
  (
    CAST(COALESCE("allocation"."allocated_minutes", 0) AS DOUBLE PRECISION) / NULLIF(60.0, 0)
  ) AS "allocated_hours",
  (
    CAST((
      SPRINT_CAPACITY_MINUTES("u"."id", "b"."company_id", "b"."sprint_starts_on", "b"."sprint_ends_on") - COALESCE("allocation"."allocated_minutes", 0)
    ) AS DOUBLE PRECISION) / NULLIF(60.0, 0)
  ) AS "free_hours",
  "b"."id" AS "board_id",
  "u"."id" AS "user_id",
  "b"."company_id" AS "company_id"
FROM (
  (
    (
      "boards" AS "b"
        JOIN (
          SELECT
            "board_members"."board_id" AS "board_id",
            "board_members"."user_id" AS "user_id"
          FROM "board_members"
          UNION
          SELECT
            "bt"."board_id" AS "board_id",
            "tm"."user_id" AS "user_id"
          FROM (
            "board_teams" AS "bt"
              JOIN "team_members" AS "tm"
                ON (
                  (
                    "tm"."team_id" = "bt"."team_id"
                  )
                )
          )
        ) AS "participants"
          ON (
            (
              "participants"."board_id" = "b"."id"
            )
          )
    )
    JOIN "users" AS "u"
      ON (
        (
          (
            "u"."id" = "participants"."user_id"
          )
          AND (
            "u"."company_id" = "b"."company_id"
          )
        )
      )
  )
  LEFT JOIN (
    SELECT
      "t"."board_id" AS "board_id",
      "a"."user_id" AS "user_id",
      SUM("t"."estimate_minutes") AS "allocated_minutes"
    FROM (
      (
        "tasks" AS "t"
          JOIN "board_stages" AS "s"
            ON (
              (
                "s"."id" = "t"."stage_id"
              )
            )
      )
      JOIN "task_assignees" AS "a"
        ON (
          (
            "a"."task_id" = "t"."id"
          )
        )
    )
    WHERE
      (
        0 = CAST("s"."is_aborted" AS INT)
      )
    GROUP BY
      "t"."board_id",
      "a"."user_id"
  ) AS "allocation"
    ON (
      (
        (
          "allocation"."board_id" = "b"."id"
        )
        AND (
          "allocation"."user_id" = "u"."id"
        )
      )
    )
)
WHERE
  (
    (
      0 = CAST("u"."is_bot" AS INT)
    )
    AND (
      0 <> CAST("b"."is_sprint" AS INT)
    )
    AND (
      NOT "b"."sprint_starts_on" IS NULL
    )
    AND (
      NOT "b"."sprint_ends_on" IS NULL
    )
  );
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_task_assignees" AS
SELECT
  "task"."number" AS "task_number",
  "task"."title" AS "task_title",
  "person"."name" AS "person",
  "person"."username" AS "person_username",
  "person"."email" AS "person_email",
  (
    "assignee"."position" + 1
  ) AS "assignee_order",
  "board"."name" AS "board",
  "stage"."name" AS "stage",
  (
    CASE
      WHEN "stage"."is_aborted"
      THEN 'Abortada'
      ELSE (
        CASE CAST("stage"."time_behaviour" AS TEXT)
          WHEN 'not_counting'
          THEN 'Sem cronômetro'
          WHEN 'counting'
          THEN 'Cronômetro ligado'
          WHEN 'paused'
          THEN 'Cronômetro pausado'
          WHEN 'done'
          THEN 'Entregue'
        END
      )
    END
  ) AS "stage_kind",
  (
    CASE
      WHEN (
        CAST("stage"."time_behaviour" AS TEXT) = 'done'
      )
      THEN 'Sim'
      ELSE 'Não'
    END
  ) AS "is_delivered",
  "project"."name" AS "project",
  "client"."name" AS "client",
  "task_type"."name" AS "task_type",
  "task"."desired_due_at" AT TIME ZONE "company"."time_zone" AS "desired_due_at",
  "assignee"."created_at" AT TIME ZONE "company"."time_zone" AS "assigned_at",
  (
    SELECT
      CAST((
        CAST(COALESCE(
          SUM(
            (
              CASE
                WHEN (
                  (
                    CAST("entry"."source" AS TEXT) = 'timer'
                  )
                  AND (
                    "entry"."ended_at" IS NULL
                  )
                )
                THEN COUNTED_TIMER_SECONDS("entry"."user_id", "entry"."company_id", "entry"."started_at", CURRENT_TIMESTAMP)
                ELSE "entry"."duration_seconds"
              END
            )
          ),
          0
        ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
      ) AS DECIMAL(10, 2))
    FROM "time_entries" AS "entry"
    WHERE
      (
        (
          "entry"."task_id" = "task"."id"
        ) AND (
          "entry"."user_id" = "person"."id"
        )
      )
  ) AS "worked_hours",
  "company"."name" AS "company_name",
  "task"."id" AS "task_id",
  "person"."id" AS "user_id",
  "board"."id" AS "board_id",
  "stage"."id" AS "stage_id",
  "project"."id" AS "project_id",
  "client"."id" AS "client_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      (
        (
          (
            (
              (
                "task_assignees" AS "assignee"
                  JOIN "tasks" AS "task"
                    ON (
                      (
                        "task"."id" = "assignee"."task_id"
                      )
                    )
              )
              JOIN (
                SELECT
                  "companies"."id" AS "id",
                  "companies"."name" AS "name",
                  COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
                FROM "companies"
              ) AS "company"
                ON (
                  (
                    "company"."id" = "task"."company_id"
                  )
                )
            )
            JOIN "users" AS "person"
              ON (
                (
                  "person"."id" = "assignee"."user_id"
                )
              )
          )
          JOIN "boards" AS "board"
            ON (
              (
                "board"."id" = "task"."board_id"
              )
            )
        )
        JOIN "board_stages" AS "stage"
          ON (
            (
              "stage"."id" = "task"."stage_id"
            )
          )
      )
      LEFT JOIN "projects" AS "project"
        ON (
          (
            "project"."id" = "task"."project_id"
          )
        )
    )
    LEFT JOIN "clients" AS "client"
      ON (
        (
          "client"."id" = "project"."client_id"
        )
      )
  )
  LEFT JOIN "task_types" AS "task_type"
    ON (
      (
        "task_type"."id" = "task"."type_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_task_followers" AS
SELECT
  "task"."number" AS "task_number",
  "task"."title" AS "task_title",
  "person"."name" AS "person",
  "person"."username" AS "person_username",
  "person"."email" AS "person_email",
  "board"."name" AS "board",
  "stage"."name" AS "stage",
  (
    CASE
      WHEN (
        CAST("stage"."time_behaviour" AS TEXT) = 'done'
      )
      THEN 'Sim'
      ELSE 'Não'
    END
  ) AS "is_delivered",
  (
    CASE WHEN "follower"."can_edit" THEN 'Sim' ELSE 'Não' END
  ) AS "can_edit",
  "follower"."created_at" AT TIME ZONE "company"."time_zone" AS "followed_at",
  "company"."name" AS "company_name",
  "task"."id" AS "task_id",
  "person"."id" AS "user_id",
  "board"."id" AS "board_id",
  "stage"."id" AS "stage_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      (
        (
          "task_followers" AS "follower"
            JOIN "tasks" AS "task"
              ON (
                (
                  "task"."id" = "follower"."task_id"
                )
              )
        )
        JOIN (
          SELECT
            "companies"."id" AS "id",
            "companies"."name" AS "name",
            COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
          FROM "companies"
        ) AS "company"
          ON (
            (
              "company"."id" = "task"."company_id"
            )
          )
      )
      JOIN "users" AS "person"
        ON (
          (
            "person"."id" = "follower"."user_id"
          )
        )
    )
    JOIN "boards" AS "board"
      ON (
        (
          "board"."id" = "task"."board_id"
        )
      )
  )
  JOIN "board_stages" AS "stage"
    ON (
      (
        "stage"."id" = "task"."stage_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_task_followups" AS
SELECT
  "main"."number" AS "main_task_number",
  "main"."title" AS "main_task_title",
  "item"."round" AS "chain_round",
  (
    "item"."position" + 1
  ) AS "step_number",
  "kind"."name" AS "task_type_name",
  "item"."planned_title" AS "planned_title",
  (
    CAST("item"."max_duration_minutes" AS DOUBLE PRECISION) / NULLIF(60.0, 0)
  ) AS "maximum_duration_hours",
  "created"."number" AS "created_task_number",
  "created"."title" AS "created_task_title",
  "item"."company_id" AS "company_id",
  "item"."task_id" AS "main_task_id",
  "item"."id" AS "followup_id"
FROM (
  (
    (
      "task_followups" AS "item"
        JOIN "tasks" AS "main"
          ON (
            (
              "main"."id" = "item"."task_id"
            )
          )
    )
    JOIN "task_types" AS "kind"
      ON (
        (
          "kind"."id" = "item"."type_id"
        )
      )
  )
  LEFT JOIN "tasks" AS "created"
    ON (
      (
        "created"."id" = "item"."created_task_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_task_history" AS
SELECT
  CAST(COALESCE(
    CAST("task"."number" AS TEXT),
    JSONB_EXTRACT_PATH_TEXT("deletion"."payload", 'number'),
    JSONB_EXTRACT_PATH_TEXT("creation"."payload", 'after', 'number')
  ) AS BIGINT) AS "task_number",
  COALESCE(
    "task"."title",
    JSONB_EXTRACT_PATH_TEXT("deletion"."payload", 'snapshot', 'title'),
    JSONB_EXTRACT_PATH_TEXT("deletion"."payload", 'title'),
    JSONB_EXTRACT_PATH_TEXT("last_title"."payload", 'after', 'title')
  ) AS "task_title",
  (
    CASE WHEN (
      "task"."id" IS NULL
    ) THEN 'Sim' ELSE 'Não' END
  ) AS "is_task_deleted",
  (
    CASE "event"."actor_type"
      WHEN 'user'
      THEN COALESCE("actor_person"."name", '(pessoa removida)')
      WHEN 'service'
      THEN 'Token: ' || COALESCE("actor_token"."name", "event"."actor_id")
      WHEN 'importer'
      THEN 'Importação do Runrun.it'
      WHEN 'rule'
      THEN 'Regra automática'
      WHEN 'system'
      THEN 'Sistema'
      ELSE "event"."actor_type"
    END
  ) AS "done_by",
  "event"."occurred_at" AT TIME ZONE "company"."time_zone" AS "happened_at",
  (
    CASE
      WHEN (
        "event"."type" = 'task.created'
      )
      THEN 'Criou a tarefa'
      WHEN (
        (
          "event"."type" = 'task.imported'
        )
        AND (
          UPPER(JSONB_TYPEOF(JSONB_EXTRACT_PATH("event"."payload", 'before'))) = 'NULL'
        )
      )
      THEN 'Importou do Runrun.it'
      WHEN (
        "event"."type" = 'task.imported'
      )
      THEN 'Atualizou pela importação'
      WHEN (
        "event"."type" = 'task.updated'
      )
      THEN 'Alterou ' || CONCAT_WS(
        ', ',
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.title' AS jsonpath))
          THEN 'título'
          ELSE NULL
        END,
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.description' AS jsonpath))
          THEN 'descrição'
          ELSE NULL
        END,
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.projectId' AS jsonpath))
          THEN 'projeto'
          ELSE NULL
        END,
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.typeId' AS jsonpath))
          THEN 'tipo'
          ELSE NULL
        END,
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.desiredStartAt' AS jsonpath))
          THEN 'início desejado'
          ELSE NULL
        END,
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.desiredDueAt' AS jsonpath))
          THEN 'entrega desejada'
          ELSE NULL
        END,
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.isUrgent' AS jsonpath))
          THEN 'urgência'
          ELSE NULL
        END,
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.estimateMinutes' AS jsonpath))
          THEN 'estimativa'
          ELSE NULL
        END,
        CASE
          WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.isOngoing' AS jsonpath))
          THEN 'contínua'
          ELSE NULL
        END
      )
      WHEN (
        (
          "event"."type" = 'task.moved'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'fromBoardId') <> JSONB_EXTRACT_PATH_TEXT("event"."payload", 'toBoardId')
        )
      )
      THEN 'Mudou de quadro'
      WHEN (
        (
          "event"."type" = 'task.moved'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'fromStageId') = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'toStageId')
        )
      )
      THEN 'Mudou a ordem'
      WHEN (
        (
          "event"."type" = 'task.moved'
        )
        AND (
          CAST("to_stage"."time_behaviour" AS TEXT) = 'done'
        )
        AND (
          0 = CAST(COALESCE((
            CAST("from_stage"."time_behaviour" AS TEXT) = 'done'
          ), FALSE) AS INT)
        )
      )
      THEN 'Entregou'
      WHEN (
        (
          "event"."type" = 'task.moved'
        )
        AND (
          CAST("from_stage"."time_behaviour" AS TEXT) = 'done'
        )
        AND (
          0 = CAST(COALESCE((
            CAST("to_stage"."time_behaviour" AS TEXT) = 'done'
          ), FALSE) AS INT)
        )
      )
      THEN 'Reabriu'
      WHEN (
        "event"."type" = 'task.moved'
      )
      THEN 'Mudou de etapa'
      WHEN (
        "event"."type" = 'task.reopened'
      )
      THEN 'Motivo da reabertura'
      WHEN (
        "event"."type" = 'task.assigned'
      )
      THEN 'Alocou'
      WHEN (
        "event"."type" = 'task.unassigned'
      )
      THEN 'Tirou dos alocados'
      WHEN (
        "event"."type" = 'task.tags_set'
      )
      THEN 'Alterou as tags'
      WHEN (
        "event"."type" = 'task.deleted'
      )
      THEN 'Apagou a tarefa'
      WHEN (
        "event"."type" = 'task.cloned'
      )
      THEN 'Clonada de outra tarefa'
      WHEN (
        "event"."type" = 'task.chain_set'
      )
      THEN 'Redefiniu a cadeia'
      WHEN (
        "event"."type" = 'task.chain_round_started'
      )
      THEN 'Começou nova rodada da cadeia'
      WHEN (
        (
          "event"."type" = 'task.link_cut'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'link') = 'created_from'
        )
      )
      THEN 'Tarefa de origem apagada'
      WHEN (
        (
          "event"."type" = 'task.link_cut'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'link') = 'main_task'
        )
      )
      THEN 'Tarefa principal apagada'
      WHEN (
        (
          "event"."type" = 'task.link_cut'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'link') = 'followup'
        )
      )
      THEN 'Tarefa seguinte apagada'
      WHEN (
        "event"."type" = 'followup.created'
      )
      THEN 'Criada pela cadeia'
      WHEN (
        (
          "event"."type" = 'comment.created'
        )
        AND JSONB_PATH_EXISTS("event"."payload", CAST('$.copyOf' AS jsonpath))
      )
      THEN 'Recebeu um comentário copiado'
      WHEN (
        "event"."type" = 'comment.created'
      )
      THEN 'Comentou'
      WHEN (
        "event"."type" = 'comment.edited'
      )
      THEN 'Editou um comentário'
      WHEN (
        "event"."type" = 'comment.deleted'
      )
      THEN 'Apagou um comentário'
      WHEN (
        "event"."type" = 'comment.imported'
      )
      THEN 'Importou um comentário'
      WHEN (
        "event"."type" = 'attachment.created'
      )
      THEN 'Anexou um arquivo'
      WHEN (
        "event"."type" = 'attachment.deleted'
      )
      THEN 'Apagou um anexo'
      WHEN (
        "event"."type" = 'time_entry.started'
      )
      THEN 'Iniciou trabalho na tarefa'
      WHEN (
        (
          "event"."type" = 'time_entry.stopped'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'reason') = 'switched'
        )
        AND JSONB_PATH_EXISTS("event"."payload", CAST('$.switchedToTaskNumber' AS jsonpath))
      )
      THEN 'Pausou o trabalho na tarefa ao iniciar a #' || JSONB_EXTRACT_PATH_TEXT("event"."payload", 'switchedToTaskNumber')
      WHEN (
        (
          "event"."type" = 'time_entry.stopped'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'reason') = 'switched'
        )
      )
      THEN 'Pausou o trabalho na tarefa ao iniciar outra tarefa'
      WHEN (
        (
          "event"."type" = 'time_entry.stopped'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'reason') = 'stage'
        )
      )
      THEN 'Pausou o trabalho na tarefa (a tarefa mudou de etapa)'
      WHEN (
        (
          "event"."type" = 'time_entry.stopped'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'reason') = 'unassigned'
        )
      )
      THEN 'Pausou o trabalho na tarefa (saiu dos alocados)'
      WHEN (
        "event"."type" = 'time_entry.stopped'
      )
      THEN 'Pausou o trabalho na tarefa'
      WHEN (
        (
          "event"."type" = 'time_entry.added'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'source') = 'imported'
        )
      )
      THEN 'Importou tempo do Runrun.it'
      WHEN (
        (
          "event"."type" = 'time_entry.added'
        )
        AND (
          CAST(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'durationSeconds') AS BIGINT) < 0
        )
      )
      THEN 'Removeu tempo'
      WHEN (
        "event"."type" = 'time_entry.added'
      )
      THEN 'Adicionou tempo'
      WHEN (
        "event"."type" = 'time_entry.updated'
      )
      THEN 'Alterou um ajuste de tempo'
      WHEN (
        "event"."type" = 'time_entry.deleted'
      )
      THEN 'Apagou um ajuste de tempo'
      ELSE "event"."type"
    END
  ) AS "action",
  (
    CASE
      WHEN (
        (
          "event"."type" = 'task.moved'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'fromBoardId') <> JSONB_EXTRACT_PATH_TEXT("event"."payload", 'toBoardId')
        )
      )
      THEN COALESCE("from_board"."name", '(quadro removido)') || ' › ' || COALESCE("from_stage"."name", '(etapa removida)')
      WHEN (
        "event"."type" = 'task.moved'
      )
      THEN COALESCE("from_stage"."name", '(etapa removida)')
      WHEN (
        "event"."type" = 'task.unassigned'
      )
      THEN COALESCE("person"."name", '(pessoa removida)')
      WHEN (
        "event"."type" = 'task.tags_set'
      )
      THEN (
        SELECT
          STRING_AGG("tag"."name", ', '
          ORDER BY
            "tag"."name" ASC NULLS FIRST)
        FROM "tags" AS "tag"
        WHERE
          (
            (
              "tag"."company_id" = "event"."company_id"
            )
            AND JSONB_EXTRACT_PATH("event"."payload", 'before') @> TO_JSONB(CAST("tag"."id" AS TEXT))
          )
      )
      WHEN (
        "event"."type" = 'followup.created'
      )
      THEN '#' || "main_task"."number"
      WHEN (
        "event"."type" = 'task.cloned'
      )
      THEN '#' || JSONB_EXTRACT_PATH_TEXT("event"."payload", 'fromNumber')
      WHEN (
        "event"."type" = 'task.link_cut'
      )
      THEN '#' || JSONB_EXTRACT_PATH_TEXT("event"."payload", 'deletedTaskNumber')
      WHEN (
        (
          "event"."type" IN ('time_entry.updated', 'time_entry.deleted')
        )
        AND JSONB_PATH_EXISTS("event"."payload", CAST('$.before.durationSeconds' AS jsonpath))
      )
      THEN CASE
        WHEN (
          CAST(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'durationSeconds') AS BIGINT) < 0
        )
        THEN '-'
        ELSE ''
      END || FLOOR(
        (
          CAST(ABS(
            CAST(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'durationSeconds') AS BIGINT)
          ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
        )
      ) || 'h' || LPAD(
        CAST(FLOOR(
          (
            CAST((
              CAST(ABS(
                CAST(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'durationSeconds') AS BIGINT)
              ) AS DECIMAL) % CAST(3600 AS DECIMAL)
            ) AS DOUBLE PRECISION) / NULLIF(60, 0)
          )
        ) AS TEXT),
        2,
        '0'
      )
      WHEN (
        "event"."type" <> 'task.updated'
      )
      THEN NULL
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.before.title' AS jsonpath))
      THEN JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'title')
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.before.projectId' AS jsonpath))
      THEN COALESCE("before_project"."name", '(nenhum)')
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.before.typeId' AS jsonpath))
      THEN COALESCE("before_type"."name", '(nenhum)')
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.before.desiredStartAt' AS jsonpath))
      THEN COALESCE(
        TO_CHAR(
          CAST(REPLACE(
            REPLACE(
              NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'desiredStartAt'), 'null'),
              'T',
              ' '
            ),
            'Z',
            ''
          ) AS TIMESTAMPTZ) AT TIME ZONE "company"."time_zone",
          'DD/MM/YYYY HH24:MI'
        ),
        '(sem data)'
      )
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.before.desiredDueAt' AS jsonpath))
      THEN COALESCE(
        TO_CHAR(
          CAST(REPLACE(
            REPLACE(
              NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'desiredDueAt'), 'null'),
              'T',
              ' '
            ),
            'Z',
            ''
          ) AS TIMESTAMPTZ) AT TIME ZONE "company"."time_zone",
          'DD/MM/YYYY HH24:MI'
        ),
        '(sem data)'
      )
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.before.isUrgent' AS jsonpath))
      THEN (
        CASE
          WHEN (
            JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'isUrgent') = 'true'
          )
          THEN 'Sim'
          ELSE 'Não'
        END
      )
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.before.estimateMinutes' AS jsonpath))
      THEN COALESCE(
        FLOOR(
          (
            CAST(NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'estimateMinutes'), 'null') AS DOUBLE PRECISION) / NULLIF(60, 0)
          )
        ) || 'h' || LPAD(
          CAST((
            CAST(NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'estimateMinutes'), 'null') AS DECIMAL) % CAST(60 AS DECIMAL)
          ) AS TEXT),
          2,
          '0'
        ),
        '(sem estimativa)'
      )
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.before.isOngoing' AS jsonpath))
      THEN (
        CASE
          WHEN (
            JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'isOngoing') = 'true'
          )
          THEN 'Sim'
          ELSE 'Não'
        END
      )
    END
  ) AS "from_value",
  (
    CASE
      WHEN (
        "event"."type" IN ('task.created', 'task.imported')
      )
      THEN "created_stage"."name"
      WHEN (
        (
          "event"."type" = 'task.moved'
        )
        AND (
          JSONB_EXTRACT_PATH_TEXT("event"."payload", 'fromBoardId') <> JSONB_EXTRACT_PATH_TEXT("event"."payload", 'toBoardId')
        )
      )
      THEN COALESCE("to_board"."name", '(quadro removido)') || ' › ' || COALESCE("to_stage"."name", '(etapa removida)')
      WHEN (
        "event"."type" = 'task.moved'
      )
      THEN COALESCE("to_stage"."name", '(etapa removida)')
      WHEN (
        "event"."type" = 'task.assigned'
      )
      THEN COALESCE("person"."name", '(pessoa removida)')
      WHEN (
        "event"."type" = 'task.tags_set'
      )
      THEN (
        SELECT
          STRING_AGG("tag"."name", ', '
          ORDER BY
            "tag"."name" ASC NULLS FIRST)
        FROM "tags" AS "tag"
        WHERE
          (
            (
              "tag"."company_id" = "event"."company_id"
            )
            AND JSONB_EXTRACT_PATH("event"."payload", 'after') @> TO_JSONB(CAST("tag"."id" AS TEXT))
          )
      )
      WHEN (
        "event"."type" = 'task.chain_round_started'
      )
      THEN JSONB_EXTRACT_PATH_TEXT("event"."payload", 'round')
      WHEN (
        "event"."type" = 'task.reopened'
      )
      THEN NULLIF(
        CONCAT_WS(
          ': ',
          (
            CASE JSONB_EXTRACT_PATH_TEXT("event"."payload", 'reason')
              WHEN 'misclick'
              THEN 'Clique errado'
              WHEN 'fix_problem'
              THEN 'Corrigir um problema'
              WHEN 'change_requested'
              THEN 'Mudança pedida'
              WHEN 'other'
              THEN 'Outro'
            END
          ),
          NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'note'), 'null')
        ),
        ''
      )
      WHEN (
        "event"."type" = 'attachment.created'
      )
      THEN JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'fileName')
      WHEN (
        "event"."type" = 'time_entry.stopped'
      )
      THEN CASE
        WHEN (
          TRUNC(
            EXTRACT(EPOCH FROM (
              CAST(REPLACE(REPLACE(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'endedAt'), 'T', ' '), 'Z', '') AS TIMESTAMPTZ) - CAST(REPLACE(
                REPLACE(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'pieces', '0', 'startedAt'), 'T', ' '),
                'Z',
                ''
              ) AS TIMESTAMPTZ)
            )) / 1
          ) < 0
        )
        THEN '-'
        ELSE ''
      END || FLOOR(
        (
          CAST(ABS(
            TRUNC(
              EXTRACT(EPOCH FROM (
                CAST(REPLACE(REPLACE(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'endedAt'), 'T', ' '), 'Z', '') AS TIMESTAMPTZ) - CAST(REPLACE(
                  REPLACE(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'pieces', '0', 'startedAt'), 'T', ' '),
                  'Z',
                  ''
                ) AS TIMESTAMPTZ)
              )) / 1
            )
          ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
        )
      ) || 'h' || LPAD(
        CAST(FLOOR(
          (
            CAST((
              CAST(ABS(
                TRUNC(
                  EXTRACT(EPOCH FROM (
                    CAST(REPLACE(REPLACE(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'endedAt'), 'T', ' '), 'Z', '') AS TIMESTAMPTZ) - CAST(REPLACE(
                      REPLACE(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'pieces', '0', 'startedAt'), 'T', ' '),
                      'Z',
                      ''
                    ) AS TIMESTAMPTZ)
                  )) / 1
                )
              ) AS DECIMAL) % CAST(3600 AS DECIMAL)
            ) AS DOUBLE PRECISION) / NULLIF(60, 0)
          )
        ) AS TEXT),
        2,
        '0'
      )
      WHEN (
        (
          "event"."type" IN ('time_entry.added', 'time_entry.updated')
        )
        AND JSONB_PATH_EXISTS("event"."payload", CAST('$.after.durationSeconds' AS jsonpath))
      )
      THEN CASE
        WHEN (
          CAST(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'durationSeconds') AS BIGINT) < 0
        )
        THEN '-'
        ELSE ''
      END || FLOOR(
        (
          CAST(ABS(
            CAST(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'durationSeconds') AS BIGINT)
          ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
        )
      ) || 'h' || LPAD(
        CAST(FLOOR(
          (
            CAST((
              CAST(ABS(
                CAST(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'durationSeconds') AS BIGINT)
              ) AS DECIMAL) % CAST(3600 AS DECIMAL)
            ) AS DOUBLE PRECISION) / NULLIF(60, 0)
          )
        ) AS TEXT),
        2,
        '0'
      )
      WHEN (
        "event"."type" <> 'task.updated'
      )
      THEN NULL
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.title' AS jsonpath))
      THEN JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'title')
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.projectId' AS jsonpath))
      THEN COALESCE("after_project"."name", '(nenhum)')
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.typeId' AS jsonpath))
      THEN COALESCE("after_type"."name", '(nenhum)')
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.desiredStartAt' AS jsonpath))
      THEN COALESCE(
        TO_CHAR(
          CAST(REPLACE(
            REPLACE(
              NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'desiredStartAt'), 'null'),
              'T',
              ' '
            ),
            'Z',
            ''
          ) AS TIMESTAMPTZ) AT TIME ZONE "company"."time_zone",
          'DD/MM/YYYY HH24:MI'
        ),
        '(sem data)'
      )
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.desiredDueAt' AS jsonpath))
      THEN COALESCE(
        TO_CHAR(
          CAST(REPLACE(
            REPLACE(
              NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'desiredDueAt'), 'null'),
              'T',
              ' '
            ),
            'Z',
            ''
          ) AS TIMESTAMPTZ) AT TIME ZONE "company"."time_zone",
          'DD/MM/YYYY HH24:MI'
        ),
        '(sem data)'
      )
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.isUrgent' AS jsonpath))
      THEN (
        CASE
          WHEN (
            JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'isUrgent') = 'true'
          )
          THEN 'Sim'
          ELSE 'Não'
        END
      )
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.estimateMinutes' AS jsonpath))
      THEN COALESCE(
        FLOOR(
          (
            CAST(NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'estimateMinutes'), 'null') AS DOUBLE PRECISION) / NULLIF(60, 0)
          )
        ) || 'h' || LPAD(
          CAST((
            CAST(NULLIF(JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'estimateMinutes'), 'null') AS DECIMAL) % CAST(60 AS DECIMAL)
          ) AS TEXT),
          2,
          '0'
        ),
        '(sem estimativa)'
      )
      WHEN JSONB_PATH_EXISTS("event"."payload", CAST('$.after.isOngoing' AS jsonpath))
      THEN (
        CASE
          WHEN (
            JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'isOngoing') = 'true'
          )
          THEN 'Sim'
          ELSE 'Não'
        END
      )
    END
  ) AS "to_value",
  "company"."name" AS "company_name",
  "event"."type" AS "event_type",
  "event"."seq" AS "event_sequence",
  "event"."id" AS "event_id",
  "event"."event_task_id" AS "task_id",
  "event"."actor_id" AS "actor_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      (
        (
          (
            (
              (
                (
                  (
                    (
                      (
                        (
                          (
                            (
                              (
                                (
                                  (
                                    (
                                      SELECT
                                        "events"."id" AS "id",
                                        "events"."seq" AS "seq",
                                        "events"."company_id" AS "company_id",
                                        "events"."type" AS "type",
                                        "events"."entity_type" AS "entity_type",
                                        "events"."entity_id" AS "entity_id",
                                        "events"."actor_type" AS "actor_type",
                                        "events"."actor_id" AS "actor_id",
                                        "events"."causation_id" AS "causation_id",
                                        "events"."payload" AS "payload",
                                        "events"."occurred_at" AS "occurred_at",
                                        "events"."dispatched_at" AS "dispatched_at",
                                        "events"."task_id" AS "task_id",
                                        (
                                          CASE
                                            WHEN (
                                              "events"."entity_type" IN ('task', 'followup')
                                            )
                                            THEN "events"."entity_id"
                                            ELSE COALESCE(
                                              JSONB_EXTRACT_PATH_TEXT("events"."payload", 'taskId'),
                                              JSONB_EXTRACT_PATH_TEXT("events"."payload", 'after', 'taskId')
                                            )
                                          END
                                        ) AS "event_task_id"
                                      FROM "events"
                                      WHERE
                                        (
                                          "events"."entity_type" IN ('task', 'followup', 'comment', 'attachment', 'time_entry')
                                        )
                                    ) AS "event"
                                    LEFT JOIN "tasks" AS "task"
                                      ON (
                                        (
                                          (
                                            "task"."id" = "event"."event_task_id"
                                          )
                                          AND (
                                            "task"."company_id" = "event"."company_id"
                                          )
                                        )
                                      )
                                  )
                                  LEFT JOIN "events" AS "deletion"
                                    ON (
                                      (
                                        "deletion"."id" = (
                                          SELECT
                                            "deleted"."id"
                                          FROM "events" AS "deleted"
                                          WHERE
                                            (
                                              (
                                                "deleted"."entity_id" = "event"."event_task_id"
                                              )
                                              AND (
                                                "deleted"."type" = 'task.deleted'
                                              )
                                            )
                                          ORDER BY
                                            "deleted"."seq" DESC NULLS LAST
                                          LIMIT 1
                                        )
                                      )
                                    )
                                )
                                LEFT JOIN "events" AS "creation"
                                  ON (
                                    (
                                      "creation"."id" = (
                                        SELECT
                                          "created"."id"
                                        FROM "events" AS "created"
                                        WHERE
                                          (
                                            (
                                              "created"."entity_id" = "event"."event_task_id"
                                            )
                                            AND (
                                              "created"."type" IN ('task.created', 'task.imported')
                                            )
                                          )
                                        ORDER BY
                                          "created"."seq" NULLS FIRST
                                        LIMIT 1
                                      )
                                    )
                                  )
                              )
                              LEFT JOIN "events" AS "last_title"
                                ON (
                                  (
                                    "last_title"."id" = (
                                      SELECT
                                        "titled"."id"
                                      FROM "events" AS "titled"
                                      WHERE
                                        (
                                          (
                                            "titled"."entity_id" = "event"."event_task_id"
                                          )
                                          AND (
                                            "titled"."type" IN ('task.created', 'task.imported', 'task.updated')
                                          )
                                          AND JSONB_PATH_EXISTS("titled"."payload", CAST('$.after.title' AS jsonpath))
                                        )
                                      ORDER BY
                                        "titled"."seq" DESC NULLS LAST
                                      LIMIT 1
                                    )
                                  )
                                )
                            )
                            JOIN (
                              SELECT
                                "companies"."id" AS "id",
                                "companies"."name" AS "name",
                                COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
                              FROM "companies"
                            ) AS "company"
                              ON (
                                (
                                  "company"."id" = "event"."company_id"
                                )
                              )
                          )
                          LEFT JOIN "users" AS "actor_person"
                            ON (
                              (
                                (
                                  "event"."actor_type" = 'user'
                                )
                                AND (
                                  "actor_person"."id" = "event"."actor_id"
                                )
                              )
                            )
                        )
                        LEFT JOIN "api_tokens" AS "actor_token"
                          ON (
                            (
                              (
                                "event"."actor_type" = 'service'
                              )
                              AND (
                                "actor_token"."id" = "event"."actor_id"
                              )
                            )
                          )
                      )
                      LEFT JOIN "board_stages" AS "created_stage"
                        ON (
                          (
                            "created_stage"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'stageId')
                          )
                        )
                    )
                    LEFT JOIN "board_stages" AS "from_stage"
                      ON (
                        (
                          "from_stage"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'fromStageId')
                        )
                      )
                  )
                  LEFT JOIN "board_stages" AS "to_stage"
                    ON (
                      (
                        "to_stage"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'toStageId')
                      )
                    )
                )
                LEFT JOIN "boards" AS "from_board"
                  ON (
                    (
                      "from_board"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'fromBoardId')
                    )
                  )
              )
              LEFT JOIN "boards" AS "to_board"
                ON (
                  (
                    "to_board"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'toBoardId')
                  )
                )
            )
            LEFT JOIN "users" AS "person"
              ON (
                (
                  "person"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'userId')
                )
              )
          )
          LEFT JOIN "tasks" AS "main_task"
            ON (
              (
                "main_task"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'mainTaskId')
              )
            )
        )
        LEFT JOIN "projects" AS "before_project"
          ON (
            (
              "before_project"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'projectId')
            )
          )
      )
      LEFT JOIN "projects" AS "after_project"
        ON (
          (
            "after_project"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'projectId')
          )
        )
    )
    LEFT JOIN "task_types" AS "before_type"
      ON (
        (
          "before_type"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'before', 'typeId')
        )
      )
  )
  LEFT JOIN "task_types" AS "after_type"
    ON (
      (
        "after_type"."id" = JSONB_EXTRACT_PATH_TEXT("event"."payload", 'after', 'typeId')
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_task_reopenings" AS
SELECT
  "task"."number" AS "task_number",
  "task"."title" AS "task_title",
  COALESCE("board"."name", '(quadro removido)') AS "board",
  "project"."name" AS "project",
  "client"."name" AS "client",
  (
    CASE "reopening"."actor_type"
      WHEN 'user'
      THEN COALESCE("person"."name", '(pessoa removida)')
      WHEN 'service'
      THEN 'Token: ' || COALESCE("token"."name", "reopening"."actor_id")
      WHEN 'importer'
      THEN 'Importação do Runrun.it'
      WHEN 'rule'
      THEN 'Regra automática'
      WHEN 'system'
      THEN 'Sistema'
      ELSE "reopening"."actor_type"
    END
  ) AS "reopened_by",
  "reopening"."occurred_at" AT TIME ZONE "company"."time_zone" AS "reopened_at",
  "reopening"."finished_at" AT TIME ZONE "company"."time_zone" AS "finished_at",
  CAST((
    CAST(TRUNC(
      EXTRACT(EPOCH FROM (
        "reopening"."occurred_at" - "reopening"."finished_at"
      )) / 1
    ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
  ) AS DECIMAL(10, 2)) AS "hours_from_finish_to_reopen",
  COALESCE("from_stage"."name", '(etapa removida)') AS "from_stage",
  (
    CASE WHEN "from_stage"."is_aborted" THEN 'Abortada' ELSE 'Entregue' END
  ) AS "from_stage_kind",
  COALESCE("to_stage"."name", '(etapa removida)') AS "to_stage",
  (
    CASE JSONB_EXTRACT_PATH_TEXT("reopening"."payload", 'reason')
      WHEN 'misclick'
      THEN 'Clique errado'
      WHEN 'fix_problem'
      THEN 'Corrigir um problema'
      WHEN 'change_requested'
      THEN 'Mudança pedida'
      WHEN 'other'
      THEN 'Outro'
    END
  ) AS "reason",
  NULLIF(JSONB_EXTRACT_PATH_TEXT("reopening"."payload", 'note'), 'null') AS "reason_note",
  "company"."name" AS "company_name",
  "task"."id" AS "task_id",
  "board"."id" AS "board_id",
  "project"."id" AS "project_id",
  "client"."id" AS "client_id",
  (
    CASE WHEN (
      "reopening"."actor_type" = 'user'
    ) THEN "reopening"."actor_id" END
  ) AS "reopened_by_user_id",
  "reopening"."id" AS "event_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      (
        (
          (
            (
              (
                (
                  (
                    SELECT
                      "events"."id" AS "id",
                      "events"."company_id" AS "company_id",
                      "events"."entity_id" AS "entity_id",
                      "events"."actor_type" AS "actor_type",
                      "events"."actor_id" AS "actor_id",
                      "events"."payload" AS "payload",
                      "events"."occurred_at" AS "occurred_at",
                      CAST(REPLACE(
                        REPLACE(JSONB_EXTRACT_PATH_TEXT("events"."payload", 'finishedAt'), 'T', ' '),
                        'Z',
                        ''
                      ) AS TIMESTAMPTZ) AS "finished_at"
                    FROM "events"
                    WHERE
                      (
                        "events"."type" = 'task.reopened'
                      )
                  ) AS "reopening"
                  JOIN "tasks" AS "task"
                    ON (
                      (
                        (
                          "task"."id" = "reopening"."entity_id"
                        )
                        AND (
                          "task"."company_id" = "reopening"."company_id"
                        )
                      )
                    )
                )
                JOIN (
                  SELECT
                    "companies"."id" AS "id",
                    "companies"."name" AS "name",
                    COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
                  FROM "companies"
                ) AS "company"
                  ON (
                    (
                      "company"."id" = "reopening"."company_id"
                    )
                  )
              )
              LEFT JOIN "board_stages" AS "from_stage"
                ON (
                  (
                    "from_stage"."id" = JSONB_EXTRACT_PATH_TEXT("reopening"."payload", 'fromStageId')
                  )
                )
            )
            LEFT JOIN "board_stages" AS "to_stage"
              ON (
                (
                  "to_stage"."id" = JSONB_EXTRACT_PATH_TEXT("reopening"."payload", 'toStageId')
                )
              )
          )
          LEFT JOIN "boards" AS "board"
            ON (
              (
                "board"."id" = "from_stage"."board_id"
              )
            )
        )
        LEFT JOIN "projects" AS "project"
          ON (
            (
              "project"."id" = "task"."project_id"
            )
          )
      )
      LEFT JOIN "clients" AS "client"
        ON (
          (
            "client"."id" = "project"."client_id"
          )
        )
    )
    LEFT JOIN "users" AS "person"
      ON (
        (
          (
            "reopening"."actor_type" = 'user'
          )
          AND (
            "person"."id" = "reopening"."actor_id"
          )
        )
      )
  )
  LEFT JOIN "api_tokens" AS "token"
    ON (
      (
        (
          "reopening"."actor_type" = 'service'
        )
        AND (
          "token"."id" = "reopening"."actor_id"
        )
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_tasks" AS
SELECT
  "task"."number" AS "task_number",
  "task"."title" AS "title",
  "board"."name" AS "board",
  "stage"."name" AS "stage",
  (
    CASE
      WHEN "stage"."is_aborted"
      THEN 'Abortada'
      ELSE (
        CASE CAST("stage"."time_behaviour" AS TEXT)
          WHEN 'not_counting'
          THEN 'Sem cronômetro'
          WHEN 'counting'
          THEN 'Cronômetro ligado'
          WHEN 'paused'
          THEN 'Cronômetro pausado'
          WHEN 'done'
          THEN 'Entregue'
        END
      )
    END
  ) AS "stage_kind",
  "project"."name" AS "project",
  "client"."name" AS "client",
  "task_type"."name" AS "task_type",
  (
    CASE WHEN "task"."is_urgent" THEN 'Sim' ELSE 'Não' END
  ) AS "is_urgent",
  (
    CASE WHEN "task"."is_closed" THEN 'Sim' ELSE 'Não' END
  ) AS "is_closed",
  (
    CASE
      WHEN (
        CAST("stage"."time_behaviour" AS TEXT) = 'done'
      )
      THEN 'Sim'
      ELSE 'Não'
    END
  ) AS "is_delivered",
  (
    SELECT
      STRING_AGG("person"."name", ', '
      ORDER BY
        "assignee"."position" ASC NULLS FIRST)
    FROM (
      "task_assignees" AS "assignee"
        JOIN "users" AS "person"
          ON (
            (
              "person"."id" = "assignee"."user_id"
            )
          )
    )
    WHERE
      (
        "assignee"."task_id" = "task"."id"
      )
  ) AS "assignees",
  "creator"."name" AS "created_by",
  (
    SELECT
      STRING_AGG("tag"."name", ', '
      ORDER BY
        "tag"."name" ASC NULLS FIRST)
    FROM (
      "task_tags" AS "task_tag"
        JOIN "tags" AS "tag"
          ON (
            (
              "tag"."id" = "task_tag"."tag_id"
            )
          )
    )
    WHERE
      (
        "task_tag"."task_id" = "task"."id"
      )
  ) AS "tags",
  "task"."created_at" AT TIME ZONE "company"."time_zone" AS "created_at",
  "task"."desired_start_at" AT TIME ZONE "company"."time_zone" AS "desired_start_at",
  "task"."desired_due_at" AT TIME ZONE "company"."time_zone" AS "desired_due_at",
  (
    CASE
      WHEN (
        CAST("stage"."time_behaviour" AS TEXT) = 'done'
      )
      THEN "task"."delivered_moment" AT TIME ZONE "company"."time_zone"
    END
  ) AS "delivered_at",
  "task"."runrunit_started_at" AT TIME ZONE "company"."time_zone" AS "runrunit_started_at",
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
                            REGEXP_REPLACE("task"."description" COLLATE "C", '<br\s*/?>', CHR(10), 1, 0, 'igg') COLLATE "C",
                            '<li[^>]*>',
                            CHR(10) || '- ',
                            1,
                            0,
                            'igg'
                          ) COLLATE "C",
                          '</(p|div|ul|ol|h[1-6]|blockquote|pre|tr)>',
                          CHR(10),
                          1,
                          0,
                          'igg'
                        ) COLLATE "C",
                        '<[^>]*>',
                        '',
                        'gg'
                      ),
                      '&nbsp;',
                      ' '
                    ),
                    '&lt;',
                    '<'
                  ),
                  '&gt;',
                  '>'
                ),
                '&quot;',
                '"'
              ),
              '&#39;',
              ''''
            ),
            '&#x27;',
            ''''
          ),
          '&apos;',
          ''''
        ),
        '&amp;',
        '&'
      ) COLLATE "C",
      '[ 	]*' || CHR(10) || '\s*',
      CHR(10),
      'gg'
    ) COLLATE "C",
    '^\s+|\s+$',
    '',
    'gg'
  ) AS "description_text",
  (
    SELECT
      COUNT(0)
    FROM "task_comments" AS "task_comment"
    WHERE
      (
        "task_comment"."task_id" = "task"."id"
      )
  ) AS "comment_count",
  CAST((
    CAST("task_type"."standard_effort_minutes" AS DOUBLE PRECISION) / NULLIF(60, 0)
  ) AS DECIMAL(10, 2)) AS "type_standard_effort_hours",
  CAST((
    CAST("task"."estimate_minutes" AS DOUBLE PRECISION) / NULLIF(60, 0)
  ) AS DECIMAL(10, 2)) AS "estimate_hours",
  (
    CASE WHEN "task"."is_ongoing" THEN 'Sim' ELSE 'Não' END
  ) AS "is_ongoing",
  (
    SELECT
      CAST((
        CAST(COALESCE(
          SUM(
            (
              CASE
                WHEN (
                  (
                    CAST("entry"."source" AS TEXT) = 'timer'
                  )
                  AND (
                    "entry"."ended_at" IS NULL
                  )
                )
                THEN COUNTED_TIMER_SECONDS("entry"."user_id", "entry"."company_id", "entry"."started_at", CURRENT_TIMESTAMP)
                ELSE "entry"."duration_seconds"
              END
            )
          ),
          0
        ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
      ) AS DECIMAL(10, 2))
    FROM "time_entries" AS "entry"
    WHERE
      (
        "entry"."task_id" = "task"."id"
      )
  ) AS "worked_hours",
  (
    SELECT
      COUNT(0)
    FROM "events" AS "reopening"
    WHERE
      (
        (
          "reopening"."entity_id" = "task"."id"
        )
        AND (
          "reopening"."type" = 'task.reopened'
        )
      )
  ) AS "reopen_count",
  COALESCE(
    "main_task"."number",
    (
      CASE
        WHEN EXISTS(
          SELECT
            1
          FROM "task_followups" AS "chain_item"
          WHERE
            (
              "chain_item"."task_id" = "task"."id"
            )
        )
        THEN "task"."number"
      END
    )
  ) AS "chain_main_task_number",
  COALESCE(
    "followup"."round",
    (
      SELECT
        MAX("chain_item"."round")
      FROM "task_followups" AS "chain_item"
      WHERE
        (
          "chain_item"."task_id" = "task"."id"
        )
    )
  ) AS "chain_round",
  "task"."created_from_task_number" AS "created_from_task_number",
  "company"."name" AS "company_name",
  "task"."id" AS "task_id",
  "board"."id" AS "board_id",
  "stage"."id" AS "stage_id",
  "project"."id" AS "project_id",
  "client"."id" AS "client_id",
  "task_type"."id" AS "task_type_id",
  "task"."created_by" AS "created_by_user_id",
  "main_task"."id" AS "chain_main_task_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      (
        (
          (
            (
              (
                (
                  (
                    SELECT
                      "tasks"."id" AS "id",
                      "tasks"."company_id" AS "company_id",
                      "tasks"."number" AS "number",
                      "tasks"."title" AS "title",
                      "tasks"."board_id" AS "board_id",
                      "tasks"."stage_id" AS "stage_id",
                      "tasks"."project_id" AS "project_id",
                      "tasks"."type_id" AS "type_id",
                      "tasks"."is_urgent" AS "is_urgent",
                      "tasks"."is_closed" AS "is_closed",
                      "tasks"."created_by" AS "created_by",
                      "tasks"."description" AS "description",
                      "tasks"."created_at" AS "created_at",
                      "tasks"."desired_start_at" AS "desired_start_at",
                      "tasks"."desired_due_at" AS "desired_due_at",
                      "tasks"."main_task_id" AS "main_task_id",
                      "tasks"."created_from_task_number" AS "created_from_task_number",
                      "tasks"."estimate_minutes" AS "estimate_minutes",
                      "tasks"."is_ongoing" AS "is_ongoing",
                      "tasks"."runrunit_started_at" AS "runrunit_started_at",
                      COALESCE(
                        (
                          SELECT
                            MAX("moved"."occurred_at")
                          FROM "events" AS "moved"
                          WHERE
                            (
                              (
                                "moved"."entity_id" = "tasks"."id"
                              )
                              AND (
                                "moved"."type" = 'task.moved'
                              )
                              AND (
                                JSONB_EXTRACT_PATH_TEXT("moved"."payload", 'toStageId') = "tasks"."stage_id"
                              )
                              AND (
                                JSONB_EXTRACT_PATH_TEXT("moved"."payload", 'fromStageId') <> "tasks"."stage_id"
                              )
                            )
                        ),
                        "tasks"."runrunit_closed_at"
                      ) AS "delivered_moment"
                    FROM "tasks"
                  ) AS "task"
                  JOIN (
                    SELECT
                      "companies"."id" AS "id",
                      "companies"."name" AS "name",
                      COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
                    FROM "companies"
                  ) AS "company"
                    ON (
                      (
                        "company"."id" = "task"."company_id"
                      )
                    )
                )
                JOIN "boards" AS "board"
                  ON (
                    (
                      "board"."id" = "task"."board_id"
                    )
                  )
              )
              JOIN "board_stages" AS "stage"
                ON (
                  (
                    "stage"."id" = "task"."stage_id"
                  )
                )
            )
            LEFT JOIN "projects" AS "project"
              ON (
                (
                  "project"."id" = "task"."project_id"
                )
              )
          )
          LEFT JOIN "clients" AS "client"
            ON (
              (
                "client"."id" = "project"."client_id"
              )
            )
        )
        LEFT JOIN "task_types" AS "task_type"
          ON (
            (
              "task_type"."id" = "task"."type_id"
            )
          )
      )
      LEFT JOIN "users" AS "creator"
        ON (
          (
            "creator"."id" = "task"."created_by"
          )
        )
    )
    LEFT JOIN "tasks" AS "main_task"
      ON (
        (
          "main_task"."id" = "task"."main_task_id"
        )
      )
  )
  LEFT JOIN "task_followups" AS "followup"
    ON (
      (
        "followup"."created_task_id" = "task"."id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_team_task_types" AS
SELECT
  "t"."name" AS "team",
  "tt"."name" AS "task_type",
  "link"."team_id" AS "team_id",
  "link"."task_type_id" AS "task_type_id",
  "link"."company_id" AS "company_id"
FROM (
  (
    "team_task_types" AS "link"
      JOIN "teams" AS "t"
        ON (
          (
            "t"."id" = "link"."team_id"
          )
        )
  )
  JOIN "task_types" AS "tt"
    ON (
      (
        "tt"."id" = "link"."task_type_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_teams" AS
SELECT
  "team"."name" AS "team",
  (
    CASE WHEN "team"."is_archived" THEN 'Sim' ELSE 'Não' END
  ) AS "is_archived",
  (
    CASE WHEN "team"."is_locked" THEN 'Sim' ELSE 'Não' END
  ) AS "is_locked",
  (
    SELECT
      STRING_AGG("person"."name", ', '
      ORDER BY
        "person"."name" ASC NULLS FIRST)
    FROM (
      "team_members" AS "membership"
        JOIN "users" AS "person"
          ON (
            (
              "person"."id" = "membership"."user_id"
            )
          )
    )
    WHERE
      (
        "membership"."team_id" = "team"."id"
      )
  ) AS "members",
  (
    SELECT
      STRING_AGG("person"."name", ', '
      ORDER BY
        "person"."name" ASC NULLS FIRST)
    FROM (
      "team_members" AS "membership"
        JOIN "users" AS "person"
          ON (
            (
              "person"."id" = "membership"."user_id"
            )
          )
    )
    WHERE
      (
        (
          "membership"."team_id" = "team"."id"
        )
        AND (
          0 <> CAST("membership"."is_manager" AS INT)
        )
      )
  ) AS "managers",
  (
    SELECT
      COUNT(0)
    FROM "team_members" AS "membership"
    WHERE
      (
        "membership"."team_id" = "team"."id"
      )
  ) AS "member_count",
  (
    SELECT
      COUNT(0)
    FROM "board_teams" AS "access"
    WHERE
      (
        "access"."team_id" = "team"."id"
      )
  ) AS "board_count",
  "team"."created_at" AT TIME ZONE "company"."time_zone" AS "created_at",
  "company"."name" AS "company_name",
  "team"."id" AS "team_id",
  "company"."id" AS "company_id"
FROM (
  "teams" AS "team"
    JOIN (
      SELECT
        "companies"."id" AS "id",
        "companies"."name" AS "name",
        COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
      FROM "companies"
    ) AS "company"
      ON (
        (
          "company"."id" = "team"."company_id"
        )
      )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_time_day_justifications" AS
SELECT
  "person"."name" AS "person_name",
  "explanation"."worked_on" AS "worked_on",
  "explanation"."reason" AS "reason",
  "explanation"."details" AS "details",
  "explanation"."user_id" AS "user_id",
  "explanation"."company_id" AS "company_id"
FROM (
  "time_day_justifications" AS "explanation"
    JOIN "users" AS "person"
      ON (
        (
          "person"."id" = "explanation"."user_id"
        )
      )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_time_entries" AS
SELECT
  "person"."name" AS "person",
  "person"."username" AS "person_username",
  "task"."number" AS "task_number",
  "task"."title" AS "task_title",
  "board"."name" AS "board",
  "stage"."name" AS "stage",
  "project"."name" AS "project",
  "client"."name" AS "client",
  "task_type"."name" AS "task_type",
  "entry"."worked_on" AS "worked_on",
  (
    CASE CAST("entry"."source" AS TEXT)
      WHEN 'timer'
      THEN 'Cronômetro'
      WHEN 'manual'
      THEN 'Ajuste manual'
      WHEN 'imported'
      THEN 'Importado do Runrun.it'
    END
  ) AS "source",
  (
    CASE
      WHEN (
        (
          CAST("entry"."source" AS TEXT) = 'timer'
        )
        AND (
          "entry"."ended_at" IS NULL
        )
      )
      THEN 'Sim'
      ELSE 'Não'
    END
  ) AS "is_running",
  "entry"."started_at" AT TIME ZONE "company"."time_zone" AS "started_at",
  "entry"."ended_at" AT TIME ZONE "company"."time_zone" AS "ended_at",
  CAST((
    CAST((
      CASE
        WHEN (
          (
            CAST("entry"."source" AS TEXT) = 'timer'
          )
          AND (
            "entry"."ended_at" IS NULL
          )
        )
        THEN COUNTED_TIMER_SECONDS("entry"."user_id", "entry"."company_id", "entry"."started_at", CURRENT_TIMESTAMP)
        ELSE "entry"."duration_seconds"
      END
    ) AS DOUBLE PRECISION) / NULLIF(3600, 0)
  ) AS DECIMAL(10, 2)) AS "hours",
  "entry"."note" AS "note",
  "company"."name" AS "company_name",
  "entry"."id" AS "time_entry_id",
  "task"."id" AS "task_id",
  "person"."id" AS "user_id",
  "board"."id" AS "board_id",
  "stage"."id" AS "stage_id",
  "project"."id" AS "project_id",
  "client"."id" AS "client_id",
  "company"."id" AS "company_id"
FROM (
  (
    (
      (
        (
          (
            (
              (
                "time_entries" AS "entry"
                  JOIN "tasks" AS "task"
                    ON (
                      (
                        "task"."id" = "entry"."task_id"
                      )
                    )
              )
              JOIN (
                SELECT
                  "companies"."id" AS "id",
                  "companies"."name" AS "name",
                  COALESCE(NULLIF("companies"."timezone", ''), 'America/Sao_Paulo') AS "time_zone"
                FROM "companies"
              ) AS "company"
                ON (
                  (
                    "company"."id" = "entry"."company_id"
                  )
                )
            )
            JOIN "users" AS "person"
              ON (
                (
                  "person"."id" = "entry"."user_id"
                )
              )
          )
          JOIN "boards" AS "board"
            ON (
              (
                "board"."id" = "task"."board_id"
              )
            )
        )
        LEFT JOIN "board_stages" AS "stage"
          ON (
            (
              "stage"."id" = "entry"."stage_id"
            )
          )
      )
      LEFT JOIN "projects" AS "project"
        ON (
          (
            "project"."id" = "task"."project_id"
          )
        )
    )
    LEFT JOIN "clients" AS "client"
      ON (
        (
          "client"."id" = "project"."client_id"
        )
      )
  )
  LEFT JOIN "task_types" AS "task_type"
    ON (
      (
        "task_type"."id" = "task"."type_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_user_api_credentials" AS
SELECT
  "c"."name" AS "company_name",
  "u"."name" AS "user_name",
  "u"."username" AS "username",
  CASE WHEN "u"."is_active" THEN 'Sim' ELSE 'Não' END AS "user_is_active",
  CASE WHEN (
    "a"."user_id" IS NULL
  ) THEN 'Não' ELSE 'Sim' END AS "has_api_credentials"
FROM (
  (
    "users" AS "u"
      JOIN "companies" AS "c"
        ON (
          (
            "c"."id" = "u"."company_id"
          )
        )
  )
  LEFT JOIN "user_api_credentials" AS "a"
    ON (
      (
        (
          "a"."user_id" = "u"."id"
        ) AND (
          "a"."company_id" = "u"."company_id"
        )
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_webhook_deliveries" AS
SELECT
  "hook"."name" AS "webhook",
  "bot"."name" AS "bot",
  "event"."type" AS "event_type",
  CAST("delivery"."status" AS TEXT) AS "status",
  "delivery"."attempts" AS "attempts",
  "delivery"."cycle_attempts" AS "cycle_attempts",
  "delivery"."last_status_code" AS "last_status_code",
  "delivery"."last_error" AS "last_error",
  "delivery"."next_attempt_at" AS "next_attempt_at_utc",
  "delivery"."completed_at" AS "completed_at_utc",
  "delivery"."created_at" AS "created_at_utc",
  "delivery"."updated_at" AS "updated_at_utc",
  "delivery"."id" AS "delivery_id",
  "hook"."id" AS "webhook_id",
  "event"."id" AS "event_id",
  "delivery"."company_id" AS "company_id"
FROM (
  (
    (
      "webhook_deliveries" AS "delivery"
        JOIN "webhooks" AS "hook"
          ON (
            (
              "hook"."id" = "delivery"."webhook_id"
            )
          )
    )
    JOIN "users" AS "bot"
      ON (
        (
          "bot"."id" = "hook"."bot_user_id"
        )
      )
  )
  JOIN "events" AS "event"
    ON (
      (
        "event"."id" = "delivery"."event_id"
      )
    )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW "report_webhooks" AS
SELECT
  "hook"."name" AS "webhook",
  "bot"."name" AS "bot",
  (
    CASE WHEN "hook"."is_active" THEN 'Sim' ELSE 'Não' END
  ) AS "is_active",
  JSONB_ARRAY_LENGTH("hook"."event_types") AS "event_type_count",
  "hook"."created_at" AS "created_at_utc",
  "hook"."updated_at" AS "updated_at_utc",
  "hook"."id" AS "webhook_id",
  "bot"."id" AS "bot_user_id",
  "hook"."company_id" AS "company_id"
FROM (
  "webhooks" AS "hook"
    JOIN "users" AS "bot"
      ON (
        (
          "bot"."id" = "hook"."bot_user_id"
        )
      )
);
--> statement-breakpoint
CREATE OR REPLACE VIEW report_work_schedules AS
SELECT person.name AS person, person.username AS person_username, week.number AS weekday_number, week.label AS weekday,
  (coalesce(schedule.work_minutes,CASE WHEN week.number<6 THEN 480 ELSE 0 END)/60.0)::numeric(5,2) AS work_hours,
  CASE WHEN schedule.user_id IS NULL THEN CASE WHEN week.number<6 THEN time '08:00' END ELSE schedule.starts_at END AS shift_starts_at,
  CASE WHEN schedule.user_id IS NULL THEN CASE WHEN week.number<6 THEN time '17:00' END ELSE schedule.ends_at END AS shift_ends_at,
  CASE WHEN schedule.user_id IS NULL THEN CASE WHEN week.number<6 THEN time '12:00' END ELSE schedule.lunch_starts_at END AS lunch_starts_at,
  CASE WHEN schedule.user_id IS NULL THEN CASE WHEN week.number<6 THEN time '13:00' END ELSE schedule.lunch_ends_at END AS lunch_ends_at,
  CASE WHEN schedule.user_id IS NULL THEN 'Sim' ELSE 'Não' END AS is_default_schedule,
  CASE WHEN person.is_active THEN 'Sim' ELSE 'Não' END AS is_active_person,
  company.name AS company_name, person.id AS user_id, company.id AS company_id
FROM users person JOIN companies company ON company.id=person.company_id
CROSS JOIN (VALUES ('monday',1,'Segunda-feira'),('tuesday',2,'Terça-feira'),('wednesday',3,'Quarta-feira'),('thursday',4,'Quinta-feira'),('friday',5,'Sexta-feira'),('saturday',6,'Sábado'),('sunday',7,'Domingo')) AS week(day,number,label)
LEFT JOIN user_work_schedules schedule ON schedule.user_id=person.id AND schedule.weekday::text=week.day
WHERE NOT person.is_bot;

--> statement-breakpoint
CREATE OR REPLACE VIEW report_time_off AS
SELECT person.name AS person, person.username AS person_username, period.starts_on, period.ends_on,
  period.ends_on-period.starts_on+1 AS calendar_days,
  (SELECT coalesce(sum(day.work_hours),0)::numeric(7,2)
   FROM generate_series(0,period.ends_on-period.starts_on) AS offset_days(n)
   JOIN report_work_schedules day ON day.user_id=period.user_id AND day.weekday_number=extract(isodow from period.starts_on+offset_days.n)::integer) AS work_hours_off,
  period.note,
  CASE WHEN period.ends_on<(CURRENT_TIMESTAMP AT TIME ZONE coalesce(nullif(company.timezone,''),'America/Sao_Paulo'))::date THEN 'Passada'
       WHEN period.starts_on>(CURRENT_TIMESTAMP AT TIME ZONE coalesce(nullif(company.timezone,''),'America/Sao_Paulo'))::date THEN 'Futura'
       ELSE 'Em andamento' END AS status,
  CASE WHEN person.is_active THEN 'Sim' ELSE 'Não' END AS is_active_person,
  period.created_at AT TIME ZONE coalesce(nullif(company.timezone,''),'America/Sao_Paulo') AS registered_at,
  company.name AS company_name, period.id AS time_off_id, person.id AS user_id, company.id AS company_id
FROM user_time_off period JOIN users person ON person.id=period.user_id JOIN companies company ON company.id=person.company_id;

--> statement-breakpoint
CREATE OR REPLACE VIEW "report_weekly_work_hours" AS
SELECT
  "day"."person" AS "person",
  "day"."person_username" AS "person_username",
  CAST(SUM("day"."work_hours") AS DECIMAL(6, 2)) AS "weekly_work_hours",
  CAST(SUM((
    CASE WHEN (
      "day"."work_hours" > 0
    ) THEN 1 ELSE 0 END
  )) AS BIGINT) AS "working_days",
  MIN("day"."is_default_schedule") AS "is_default_schedule",
  MIN("day"."is_active_person") AS "is_active_person",
  "day"."company_name" AS "company_name",
  "day"."user_id" AS "user_id",
  "day"."company_id" AS "company_id"
FROM "report_work_schedules" AS "day"
GROUP BY
  "day"."user_id",
  "day"."person",
  "day"."person_username",
  "day"."company_name",
  "day"."company_id";

--> statement-breakpoint
CREATE OR REPLACE VIEW report_column_rule_bypasses AS
SELECT task.number AS task_number, task.title AS task_title,
  coalesce(type.name,'(sem tipo)') AS task_type, coalesce(board.name,'(quadro removido)') AS board,
  coalesce(stage.name,'(etapa removida)') AS stage,
  CASE WHEN stage.time_behaviour='done' AND NOT stage.is_aborted THEN 'Sim' ELSE 'Não' END AS is_delivery,
  CASE bypassed.rule->'requirement'->>'kind'
    WHEN 'attachment_extension' THEN 'Anexo ' || replace(replace(replace((bypassed.rule->'requirement'->'extensions')::text,'[',''),']',''),'"','')
    WHEN 'description_text' THEN 'Texto na descrição: ' || (bypassed.rule->'requirement'->>'text')
    ELSE bypassed.rule->'requirement'->>'kind' END AS missing,
  CASE bypass.actor_type
    WHEN 'user' THEN coalesce(person.name,'(pessoa removida)')
    WHEN 'service' THEN 'Token: ' || coalesce(token.name,bypass.actor_id)
    WHEN 'importer' THEN 'Importação do Runrun.it' WHEN 'rule' THEN 'Regra automática' WHEN 'system' THEN 'Sistema'
    ELSE bypass.actor_type END AS moved_by,
  bypass.occurred_at AT TIME ZONE coalesce(nullif(company.timezone,''),'America/Sao_Paulo') AS moved_at,
  company.name AS company_name, task.id AS task_id, board.id AS board_id, stage.id AS stage_id,
  bypassed.rule->>'ruleId' AS rule_id, CASE WHEN bypass.actor_type='user' THEN bypass.actor_id END AS moved_by_user_id,
  bypass.id AS event_id, company.id AS company_id
FROM events bypass
JOIN LATERAL jsonb_array_elements(bypass.payload->'rules') AS bypassed(rule) ON true
JOIN tasks task ON task.id=bypass.entity_id AND task.company_id=bypass.company_id
JOIN companies company ON company.id=bypass.company_id
LEFT JOIN task_types type ON type.id=task.type_id
LEFT JOIN board_stages stage ON stage.id=bypass.payload->>'stageId'
LEFT JOIN boards board ON board.id=stage.board_id
LEFT JOIN users person ON bypass.actor_type='user' AND person.id=bypass.actor_id
LEFT JOIN api_tokens token ON bypass.actor_type='service' AND token.id=bypass.actor_id
WHERE bypass.type='task.column_rules_bypassed';
