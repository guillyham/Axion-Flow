-- Main's features that landed on MySQL while the PostgreSQL baseline was being written:
-- personal automations (MySQL 0051) and the explicit sprint participant list (MySQL 0054).
-- MySQL 0052 (sprint capacity replay guards) and 0053 (report metadata refresh) changed nothing
-- the baseline lacks. See packages/db/migrations-mysql-archive and docs/database.md.
CREATE TYPE "public"."personal_automations_trigger" AS ENUM('timer_started', 'timer_paused', 'task_delivered', 'task_aborted');
--> statement-breakpoint
CREATE TYPE "public"."personal_automation_actions_kind" AS ENUM('add_tags', 'remove_tags');
--> statement-breakpoint
CREATE TABLE "personal_automations" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE rr_ci NOT NULL REFERENCES "public"."companies"("id"),
	"user_id" char(26) COLLATE rr_ci NOT NULL REFERENCES "public"."users"("id"),
	"name" varchar(120) COLLATE rr_ci NOT NULL,
	"description" varchar(1000) COLLATE rr_ci NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"trigger" "personal_automations_trigger" NOT NULL,
	"board_id" char(26) COLLATE rr_ci REFERENCES "public"."boards"("id") ON DELETE cascade,
	"project_id" char(26) COLLATE rr_ci REFERENCES "public"."projects"("id"),
	"task_type_id" char(26) COLLATE rr_ci REFERENCES "public"."task_types"("id"),
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "personal_automations_owner_trigger_idx" ON "personal_automations" ("company_id", "user_id", "is_enabled", "trigger");
--> statement-breakpoint
-- PostgreSQL does not index foreign keys by itself; these keep deletes of the referenced rows fast.
CREATE INDEX "personal_automations_user_id_users_id_fk" ON "personal_automations" ("user_id");
--> statement-breakpoint
CREATE INDEX "personal_automations_board_id_boards_id_fk" ON "personal_automations" ("board_id");
--> statement-breakpoint
CREATE INDEX "personal_automations_project_id_projects_id_fk" ON "personal_automations" ("project_id");
--> statement-breakpoint
CREATE INDEX "personal_automations_task_type_id_task_types_id_fk" ON "personal_automations" ("task_type_id");
--> statement-breakpoint
CREATE TABLE "personal_automation_actions" (
	"id" char(26) COLLATE rr_ci PRIMARY KEY NOT NULL,
	"automation_id" char(26) COLLATE rr_ci NOT NULL,
	"position" integer NOT NULL,
	"kind" "personal_automation_actions_kind" NOT NULL,
	CONSTRAINT "personal_automation_actions_position_unique" UNIQUE("automation_id", "position"),
	CONSTRAINT "personal_actions_automation_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."personal_automations"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE "personal_automation_action_tags" (
	"action_id" char(26) COLLATE rr_ci NOT NULL,
	"tag_id" char(26) COLLATE rr_ci NOT NULL REFERENCES "public"."tags"("id"),
	CONSTRAINT "personal_automation_action_tags_action_id_tag_id_pk" PRIMARY KEY("action_id", "tag_id"),
	CONSTRAINT "personal_action_tags_action_fk" FOREIGN KEY ("action_id") REFERENCES "public"."personal_automation_actions"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "personal_automation_action_tags_tag_id_tags_id_fk" ON "personal_automation_action_tags" ("tag_id");
--> statement-breakpoint
-- Participation is opt-in and never grants board access.
CREATE TABLE "sprint_participants" (
	"board_id" char(26) COLLATE rr_ci NOT NULL REFERENCES "public"."boards"("id") ON DELETE cascade,
	"user_id" char(26) COLLATE rr_ci NOT NULL REFERENCES "public"."users"("id"),
	"company_id" char(26) COLLATE rr_ci NOT NULL REFERENCES "public"."companies"("id"),
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "sprint_participants_board_id_user_id_pk" PRIMARY KEY("board_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX "sprint_participants_user_id_idx" ON "sprint_participants" ("user_id");
--> statement-breakpoint
CREATE INDEX "sprint_participants_company_id_companies_id_fk" ON "sprint_participants" ("company_id");
--> statement-breakpoint
-- One row per automation action tag, as people would count them in a spreadsheet.
CREATE VIEW "report_personal_automations" AS
SELECT
  company.name AS company,
  person.name AS person,
  automation.name AS automation,
  automation.description,
  CASE WHEN automation.is_enabled THEN 'Sim' ELSE 'Não' END AS is_enabled,
  CASE automation.trigger
    WHEN 'timer_started' THEN 'Ativar play'
    WHEN 'timer_paused' THEN 'Pausar play'
    WHEN 'task_delivered' THEN 'Entregar tarefa'
    ELSE 'Abortar tarefa'
  END AS trigger_event,
  board.name AS board_condition,
  project.name AS project_condition,
  task_type.name AS task_type_condition,
  action.position + 1 AS action_order,
  CASE action.kind WHEN 'add_tags' THEN 'Adicionar tags' ELSE 'Remover tags' END AS action,
  tag.name AS tag,
  CASE WHEN tag.is_archived THEN 'Sim' ELSE 'Não' END AS is_tag_archived,
  automation.created_at AT TIME ZONE company.time_zone AS created_at,
  automation.updated_at AT TIME ZONE company.time_zone AS updated_at,
  automation.id AS automation_id,
  automation.company_id,
  automation.user_id,
  tag.id AS tag_id
FROM personal_automations AS automation
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = automation.company_id
JOIN users AS person ON person.id = automation.user_id
JOIN personal_automation_actions AS action ON action.automation_id = automation.id
JOIN personal_automation_action_tags AS action_tag ON action_tag.action_id = action.id
JOIN tags AS tag ON tag.id = action_tag.tag_id
LEFT JOIN boards AS board ON board.id = automation.board_id
LEFT JOIN projects AS project ON project.id = automation.project_id
LEFT JOIN task_types AS task_type ON task_type.id = automation.task_type_id;
--> statement-breakpoint
-- Capacity now counts only the people chosen as sprint participants who can still see the board
-- (same rule as activePeopleWhoSeeBoard in visibility.ts). Bots never count (Step 3).
CREATE OR REPLACE VIEW "report_sprint_capacity" AS
SELECT
  b.name AS board,
  u.name AS person,
  b.sprint_starts_on,
  b.sprint_ends_on,
  sprint_capacity_minutes(u.id, b.company_id, b.sprint_starts_on, b.sprint_ends_on)::double precision / 60.0 AS capacity_hours,
  COALESCE(allocation.allocated_minutes, 0)::double precision / 60.0 AS allocated_hours,
  (sprint_capacity_minutes(u.id, b.company_id, b.sprint_starts_on, b.sprint_ends_on)
    - COALESCE(allocation.allocated_minutes, 0))::double precision / 60.0 AS free_hours,
  b.id AS board_id,
  u.id AS user_id,
  b.company_id
FROM boards AS b
JOIN sprint_participants AS participants
  ON participants.board_id = b.id AND participants.company_id = b.company_id
JOIN users AS u
  ON u.id = participants.user_id AND u.company_id = b.company_id AND u.is_active AND NOT u.is_bot
LEFT JOIN (
  -- A task charges its full estimate to each assignee; the sprint pool itself counts it once.
  SELECT t.board_id, a.user_id, SUM(t.estimate_minutes) AS allocated_minutes
  FROM tasks AS t
  JOIN board_stages AS s ON s.id = t.stage_id
  JOIN task_assignees AS a ON a.task_id = t.id
  WHERE NOT s.is_aborted
  GROUP BY t.board_id, a.user_id
) AS allocation ON allocation.board_id = b.id AND allocation.user_id = u.id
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
--> statement-breakpoint
CREATE VIEW "report_sprint_participants" AS
SELECT
  b.name AS board,
  u.name AS person,
  c.name AS company_name,
  CASE WHEN u.is_active THEN 'Sim' ELSE 'Não' END AS is_active,
  p.board_id,
  p.user_id,
  p.company_id
FROM sprint_participants AS p
JOIN boards AS b ON b.id = p.board_id AND b.company_id = p.company_id
JOIN users AS u ON u.id = p.user_id AND u.company_id = p.company_id
JOIN companies AS c ON c.id = p.company_id;
