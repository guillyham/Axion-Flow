-- Permission reach (docs/permissions.md): a switch of a profile can reach only the person's own
-- things, those of their team, all, or (for boards) the ones they administer.
-- * permission_profile_grants.reach: empty for a switch without reaches and for one stored before
--   this migration, which then reaches as far as its key can.
-- * permission_profiles.has_reaches: whether the profile's grants carry reaches. False on every
--   profile stored before this migration, until the API converts it as it starts
--   (apps/api/src/maintenance/convert-profiles-to-reaches.ts); every profile written since is true.
-- View: report_permission_profiles shows the reach in words after each key, such as
--   `tasks.delete (da equipe)`. Same columns, so it is replaced in place.
ALTER TABLE "permission_profile_grants" ADD COLUMN "reach" varchar(16) COLLATE rr_ci;--> statement-breakpoint
ALTER TABLE "permission_profile_grants" ADD CONSTRAINT "permission_profile_grants_reach_check" CHECK ("permission_profile_grants"."reach" in ('own', 'team', 'all', 'administered'));
--> statement-breakpoint
ALTER TABLE "permission_profiles" ADD COLUMN "has_reaches" boolean DEFAULT false NOT NULL;--> statement-breakpoint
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
            "grant_row"."permission_key" || (
              CASE "grant_row"."reach"
                WHEN 'own' THEN ' (as próprias)'
                WHEN 'team' THEN ' (da equipe)'
                WHEN 'all' THEN ' (todas)'
                WHEN 'administered' THEN ' (os que administra)'
                ELSE ''
              END
            ), ', '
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
