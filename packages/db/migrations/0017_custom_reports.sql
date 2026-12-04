-- Relatórios › Personalizados (owner decision 2026-12-04, docs/reports.md): SQL a person saves to
-- run on the report_* views as the read-only reporting role, and the log of every run (who, when,
-- how many rows, how long; never the rows). Views: report_custom_reports and
-- report_custom_report_runs, both granted to the spreadsheet reader (sql/report-reader.sql).
CREATE TYPE "public"."custom_report_runs_outcome" AS ENUM('succeeded', 'failed', 'timed_out');--> statement-breakpoint
CREATE TABLE "custom_report_runs" (
	"id" char(26) COLLATE "C" PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE "C" NOT NULL,
	"report_id" char(26) COLLATE "C",
	"report_name" varchar(120) COLLATE rr_ci,
	"sql_text" text COLLATE rr_ci NOT NULL,
	"is_test" boolean NOT NULL,
	"ran_by" char(26) COLLATE "C" NOT NULL,
	"ran_at" timestamp (3) with time zone NOT NULL,
	"outcome" "custom_report_runs_outcome" NOT NULL,
	"row_count" integer NOT NULL,
	"is_truncated" boolean NOT NULL,
	"duration_milliseconds" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "custom_reports" (
	"id" char(26) COLLATE "C" PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE "C" NOT NULL,
	"name" varchar(120) COLLATE rr_ci NOT NULL,
	"description" varchar(1000) COLLATE rr_ci DEFAULT '' NOT NULL,
	"sql_text" text COLLATE rr_ci NOT NULL,
	"created_by" char(26) COLLATE "C" NOT NULL,
	"updated_by" char(26) COLLATE "C" NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "custom_report_runs" ADD CONSTRAINT "custom_report_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_report_runs" ADD CONSTRAINT "custom_report_runs_report_id_custom_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."custom_reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_report_runs" ADD CONSTRAINT "custom_report_runs_ran_by_users_id_fk" FOREIGN KEY ("ran_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_reports" ADD CONSTRAINT "custom_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_reports" ADD CONSTRAINT "custom_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_reports" ADD CONSTRAINT "custom_reports_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "custom_report_runs_company_ran_idx" ON "custom_report_runs" USING btree ("company_id","ran_at");--> statement-breakpoint
CREATE INDEX "custom_report_runs_report_id_idx" ON "custom_report_runs" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "custom_report_runs_ran_by_idx" ON "custom_report_runs" USING btree ("ran_by");--> statement-breakpoint
CREATE INDEX "custom_reports_company_name_idx" ON "custom_reports" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "custom_reports_created_by_idx" ON "custom_reports" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "custom_reports_updated_by_idx" ON "custom_reports" USING btree ("updated_by");
--> statement-breakpoint
-- One row per saved custom report, as people would read it. Enum values added above cannot be used
-- as values in this same transaction, so the runs view compares text (outcome::text) instead.
CREATE VIEW "report_custom_reports" AS
SELECT
  company.name AS company,
  report.name AS report,
  report.description,
  report.sql_text AS sql,
  author.name AS created_by,
  editor.name AS updated_by,
  report.created_at AT TIME ZONE company.time_zone AS created_at,
  report.updated_at AT TIME ZONE company.time_zone AS updated_at,
  (SELECT count(*) FROM custom_report_runs AS run WHERE run.report_id = report.id) AS run_count,
  (SELECT max(run.ran_at) FROM custom_report_runs AS run WHERE run.report_id = report.id)
    AT TIME ZONE company.time_zone AS last_ran_at,
  report.id AS report_id,
  report.company_id
FROM custom_reports AS report
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = report.company_id
JOIN users AS author ON author.id = report.created_by
JOIN users AS editor ON editor.id = report.updated_by;
--> statement-breakpoint
-- One row per run of a custom report, Testar included: who ran which report, when, how it ended,
-- how many rows came back and how long it took. Never the rows themselves.
CREATE VIEW "report_custom_report_runs" AS
SELECT
  company.name AS company,
  COALESCE(run.report_name, 'Teste sem salvar') AS report,
  CASE WHEN run.is_test THEN 'Sim' ELSE 'Não' END AS is_test,
  runner.name AS ran_by,
  run.ran_at AT TIME ZONE company.time_zone AS ran_at,
  CASE run.outcome::text
    WHEN 'succeeded' THEN 'Concluído'
    WHEN 'failed' THEN 'Recusado pelo banco'
    WHEN 'timed_out' THEN 'Tempo esgotado'
  END AS outcome,
  run.row_count,
  CASE WHEN run.is_truncated THEN 'Sim' ELSE 'Não' END AS is_truncated,
  CAST(run.duration_milliseconds / 1000.0 AS DECIMAL(10, 3)) AS duration_seconds,
  run.sql_text AS sql,
  run.id AS run_id,
  run.report_id,
  run.ran_by AS ran_by_id,
  run.company_id
FROM custom_report_runs AS run
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = run.company_id
JOIN users AS runner ON runner.id = run.ran_by;
