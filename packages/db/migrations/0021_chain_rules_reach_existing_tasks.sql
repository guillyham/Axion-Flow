-- A board's Tarefas seguintes rule reaches the tasks that exist already, as "Criar em outro quadro"
-- does (owner, 2026-12-11: "same behavior"). A main task follows its board's rule for its type
-- until somebody changes its steps:
-- * `tasks.follows_board_chain_rule` says whether it does. Every task starts on, those created
--   before this one too; off for a task whose steps were changed by hand, planned on the task it
--   came from, or sent with it instead of taken from the rule (read from its history below).
-- * `board_chain_rule_updates` holds the boards whose tasks the worker still has to bring in line.
--   Every board with rules starts in it, so the rules saved so far reach the older tasks once.
-- Those tasks are looked up first, before the new column locks the table.
CREATE TEMPORARY TABLE "tasks_with_their_own_steps" ON COMMIT DROP AS
SELECT DISTINCT "entity_id" AS "task_id"
FROM "events"
WHERE ("type" = 'task.chain_set'
    AND ("payload" ->> 'round' IS NOT NULL OR jsonb_array_length("payload" -> 'before') = 0))
  OR ("type" = 'task.created'
    AND "payload" ->> 'appliedChainRule' = 'false'
    AND "payload" -> 'after' -> 'followups' IS NOT NULL);
--> statement-breakpoint
CREATE TABLE "board_chain_rule_updates" (
	"board_id" char(26) COLLATE "C" PRIMARY KEY NOT NULL,
	"company_id" char(26) COLLATE "C" NOT NULL,
	"request_id" char(26) COLLATE "C" NOT NULL,
	"requested_by" char(26) COLLATE "C",
	"requested_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "follows_board_chain_rule" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "board_chain_rule_updates" ADD CONSTRAINT "board_chain_rule_updates_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_chain_rule_updates" ADD CONSTRAINT "board_chain_rule_updates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_chain_rule_updates" ADD CONSTRAINT "board_chain_rule_updates_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE "tasks" SET "follows_board_chain_rule" = false
WHERE "id" IN (SELECT "task_id" FROM "tasks_with_their_own_steps");--> statement-breakpoint
INSERT INTO "board_chain_rule_updates" ("board_id", "company_id", "request_id", "requested_by", "requested_at")
SELECT "board"."id", "board"."company_id", "board"."id",
  (SELECT "person"."id"
    FROM "events" AS "saved"
    JOIN "users" AS "person" ON "person"."id" = "saved"."actor_id" AND "saved"."actor_type" = 'user'
    WHERE "saved"."entity_id" = "board"."id" AND "saved"."type" = 'board.chain_rules_set'
    ORDER BY "saved"."seq" DESC
    LIMIT 1),
  date_trunc('milliseconds', now())
FROM "boards" AS "board"
WHERE "board"."id" IN (SELECT "board_id" FROM "board_chain_rules");
