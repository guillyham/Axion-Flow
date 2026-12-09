-- Organizar coluna, automatic (owner request 2026-12-09): the column order a board keeps, such as
-- "Urgente > Revisar o código > Implementação Web > Teste", saved on the server so the whole board
-- shares it, and a switch per column. With the switch on, a task that enters the column goes to its
-- place in that order instead of the bottom. Views: report_board_organize_order, and
-- report_boards.automatically_organized_stages.
CREATE TABLE "board_organize_order" (
	"board_id" char(26) COLLATE "C" NOT NULL,
	"company_id" char(26) COLLATE "C" NOT NULL,
	"place" integer NOT NULL,
	"is_urgent" boolean DEFAULT false NOT NULL,
	"task_type_id" char(26) COLLATE "C",
	"set_by" char(26) COLLATE "C" NOT NULL,
	"set_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "board_organize_order_board_id_place_pk" PRIMARY KEY("board_id","place"),
	CONSTRAINT "board_organize_order_board_task_type_unique" UNIQUE("board_id","task_type_id"),
	CONSTRAINT "board_organize_order_urgent_or_type_check" CHECK ("board_organize_order"."is_urgent" = ("board_organize_order"."task_type_id" is null))
);
--> statement-breakpoint
ALTER TABLE "board_stages" ADD COLUMN "is_organized_automatically" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "board_organize_order" ADD CONSTRAINT "board_organize_order_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_organize_order" ADD CONSTRAINT "board_organize_order_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_organize_order" ADD CONSTRAINT "board_organize_order_task_type_id_task_types_id_fk" FOREIGN KEY ("task_type_id") REFERENCES "public"."task_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_organize_order" ADD CONSTRAINT "board_organize_order_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_organize_order_task_type_id_idx" ON "board_organize_order" USING btree ("task_type_id");--> statement-breakpoint
CREATE INDEX "board_organize_order_company_id_idx" ON "board_organize_order" USING btree ("company_id");
--> statement-breakpoint
-- One row per entry of a board's order, first to last: the urgent tasks or one task type, who
-- saved the order and when.
CREATE VIEW "report_board_organize_order" AS
SELECT
  company.name AS company,
  board.name AS board,
  entry.place,
  CASE WHEN entry.is_urgent THEN 'Urgente' ELSE task_type.name END AS entry,
  task_type.name AS task_type,
  setter.name AS set_by,
  entry.set_at AT TIME ZONE company.time_zone AS set_at,
  entry.board_id,
  entry.task_type_id,
  entry.company_id
FROM board_organize_order AS entry
JOIN (
  SELECT id, name, COALESCE(NULLIF(timezone, ''), 'America/Sao_Paulo') AS time_zone FROM companies
) AS company ON company.id = entry.company_id
JOIN boards AS board ON board.id = entry.board_id
LEFT JOIN task_types AS task_type ON task_type.id = entry.task_type_id
JOIN users AS setter ON setter.id = entry.set_by;
--> statement-breakpoint
-- report_boards gains, last, the columns that organize entering tasks by themselves.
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
  "company"."id" AS "company_id",
  (
    SELECT
      STRING_AGG("stage"."name", ', '
      ORDER BY
        "stage"."position" ASC NULLS FIRST)
    FROM "board_stages" AS "stage"
    WHERE
      (
        ("stage"."board_id" = "board"."id")
        AND "stage"."is_organized_automatically"
      )
  ) AS "automatically_organized_stages"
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
