-- Imported time may be negative (owner, 2026-12-10: the spreadsheets must give exactly Runrun.it's
-- data). Runrun.it's Timesheet lists time typed off by hand as a negative "Não" line, and
-- `pnpm time:reimport` brings those lines as imported entries; until now only time typed here
-- (Ajustar) could be negative. The timer still never counts back. Constraint only: no data changes.
ALTER TABLE "time_entries" DROP CONSTRAINT "time_entries_negative_only_manual_check";--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_negative_not_timer_check" CHECK ("time_entries"."duration_seconds" >= 0 or "time_entries"."source" <> 'timer');