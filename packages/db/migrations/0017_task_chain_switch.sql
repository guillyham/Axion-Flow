-- Tarefas encadeadas on or off, per task (owner request 2026-12-10: "a toggle to enable or disable
-- the generation of the nested tasks, default on"). Off, delivering the main task neither offers
-- nor creates its chain's tasks, and a "Criar em outro quadro" rule creates nothing from it; the
-- steps stay as they were for when it is turned on again. Every task starts on.
-- View: report_tasks gains `is_chain_enabled` (Sim/Não) after `is_ongoing`; it is dropped and made
-- again, so run `pnpm report-reader` after migrating to grant it to the read-only user again.
ALTER TABLE "tasks" ADD COLUMN "is_chain_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
DROP VIEW "report_tasks";--> statement-breakpoint
CREATE VIEW "report_tasks" AS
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
    CASE WHEN "task"."is_chain_enabled" THEN 'Sim' ELSE 'Não' END
  ) AS "is_chain_enabled",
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
                      "tasks"."is_chain_enabled" AS "is_chain_enabled",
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

