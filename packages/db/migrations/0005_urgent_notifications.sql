-- Making a task urgent tells its assignees and its creator (owner request 2026-12-08):
-- `notifications.kind` gains `urgent`. Nothing writes the new value in this migration, so adding
-- it inside the migrator's transaction is allowed.
ALTER TYPE "public"."notifications_kind" ADD VALUE 'urgent';
