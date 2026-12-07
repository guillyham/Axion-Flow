-- `events` is the permanent history and the outbox: a row is never deleted and never changed,
-- except `dispatched_at`, which the worker sets once the event's handlers ran (docs/database.md,
-- "events"). Grants alone cannot hold that: the app's role needs UPDATE for `dispatched_at`, and an
-- installation that followed the older, broader grants gave it DELETE too. These triggers refuse
-- every other change, whichever role makes it; only the table's owner or a superuser can remove
-- them. The baseline is released, so this is a migration of its own (docs/development.md).
CREATE FUNCTION "rr_keep_events_permanent"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Every column but dispatched_at must stay as it was. task_id is generated from the payload,
    -- which is compared, and is left out because a BEFORE trigger sees it before it is computed.
    IF (to_jsonb(NEW) - 'dispatched_at' - 'task_id') = (to_jsonb(OLD) - 'dispatched_at' - 'task_id') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'events are permanent history: only dispatched_at may change (% refused)', TG_OP
    USING ERRCODE = 'restrict_violation';
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "rr_keep_events_permanent"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "events_keep_permanent" BEFORE UPDATE OR DELETE ON "events"
  FOR EACH ROW EXECUTE FUNCTION "rr_keep_events_permanent"();
--> statement-breakpoint
CREATE TRIGGER "events_keep_permanent_on_truncate" BEFORE TRUNCATE ON "events"
  FOR EACH STATEMENT EXECUTE FUNCTION "rr_keep_events_permanent"();
