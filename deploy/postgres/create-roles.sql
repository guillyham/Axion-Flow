-- The bundled PostgreSQL's roles and database (docker-compose.bundled-postgres.yml), the same
-- ones docs/deployment.md asks an administrator to create: a schema owner that runs the
-- migrations and a runtime role for the app, with no administrative rights.
-- Run once, on an empty data volume, as the superuser in the `postgres` database, by
-- initdb/10-axion-flow.sh. Names and passwords are psql variables; the passwords come from .env.
-- packages/db/src/bundled-postgres-roles.test.ts runs this file too.

-- Owns the database and its schema; `migrate` logs in as it.
CREATE ROLE :"migrator_role" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'migrator_password';

-- The api and the worker: rows only, never the schema (grant-runtime-role.sql).
CREATE ROLE :"app_role" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT
  PASSWORD :'app_password';

CREATE DATABASE :"database" OWNER :"migrator_role" ENCODING 'UTF8' TEMPLATE template0;
