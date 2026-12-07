-- Who may do what in the bundled PostgreSQL's database, before the first migration
-- (docs/deployment.md, "Initial setup"). Run once, on an empty data volume, as the superuser in
-- the new database, by initdb/10-axion-flow.sh, with the psql variables of create-roles.sql.

-- Only the migrator and the app connect, and only the migrator (the owner) makes temporary
-- tables. `pnpm report-reader` lets the spreadsheet reader in itself.
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"database" TO :"migrator_role", :"app_role";

-- Only the migrator creates objects in the schema.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO :"migrator_role";

-- Tables and sequences the migrator creates are the app's to read and write at once, including
-- those of later releases. grant-runtime-role.sql narrows `events` after every migration.
ALTER DEFAULT PRIVILEGES FOR ROLE :"migrator_role" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migrator_role" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"app_role";
