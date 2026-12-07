-- The installer's first user (owner request 2026-12-07): install.sh creates `admin` / `admin` so
-- the first login needs nothing else. That account only manages people (Configurações ›
-- Usuários) and, once the company has an administrator of its own, is deleted for good: the one
-- person ever deleted (apps/api/src/commands/setup-account.ts). This column marks it; at most one
-- per company. report_people shows it as its last column, `is_setup_account`.
ALTER TABLE "users" ADD COLUMN "is_setup_account" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "users_setup_account_unique" ON "users" USING btree ("company_id") WHERE "users"."is_setup_account";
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
  "company"."id" AS "company_id",
  (
    CASE WHEN "person"."is_setup_account" THEN 'Sim' ELSE 'Não' END
  ) AS "is_setup_account"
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
