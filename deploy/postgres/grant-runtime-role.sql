-- The runtime role's grants (docs/deployment.md, "After migration"), applied by the one-shot
-- `db-grants` service of docker-compose.bundled-postgres.yml after every `migrate`, as the
-- migrator, in one transaction. Running it again changes nothing. The api and the worker start
-- only after it succeeded.
-- packages/db/src/bundled-postgres-roles.test.ts runs this file too.

GRANT CONNECT ON DATABASE :"database" TO :"app_role";
GRANT USAGE ON SCHEMA public TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app_role";
-- Functions keep PostgreSQL's default EXECUTE for everyone; the trigger that keeps events
-- permanent is the exception (migration 0002). Said again here because a restore made with
-- `pg_restore --no-privileges` (docs/self-hosting.md) leaves out what migrations revoked.
REVOKE ALL ON FUNCTION rr_keep_events_permanent() FROM PUBLIC;

-- `events` is permanent history: the app only adds rows and sets dispatched_at (the worker's
-- outbox). Revoking UPDATE on the table also removes any column grant, so the column grant
-- comes after it.
REVOKE UPDATE, DELETE, TRUNCATE ON events FROM :"app_role";
GRANT UPDATE (dispatched_at) ON events TO :"app_role";
