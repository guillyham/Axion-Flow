#!/bin/sh
# First start of the bundled PostgreSQL (docker-compose.bundled-postgres.yml). The image runs
# this once, when the data volume is empty, as the postgres user over the local socket, before
# the server listens on the network. It creates the roles and the database of
# docs/deployment.md with the passwords from .env, and pgvector for meaning search.
# It never creates a person: the first admin is made with seed-admin.ts (docs/self-hosting.md).
set -eu

database=rr
migrator_role=rr_migrator
app_role=rr
sql_folder=/etc/axion-flow-db

for name in RR_DB_MIGRATOR_PASSWORD RR_DB_APP_PASSWORD; do
  value=''
  eval "value=\${$name:-}"
  if [ "${#value}" -lt 24 ]; then
    echo "$name must have at least 24 characters (openssl rand -hex 32)" >&2
    exit 1
  fi
done

as_administrator() {
  psql --no-psqlrc --set=ON_ERROR_STOP=1 --username="$POSTGRES_USER" --no-password \
    --set=database="$database" --set=migrator_role="$migrator_role" --set=app_role="$app_role" \
    "$@"
}

# The passwords go to psql through \getenv, never on a command line other processes can read.
as_administrator --dbname=postgres <<SQL
\getenv migrator_password RR_DB_MIGRATOR_PASSWORD
\getenv app_password RR_DB_APP_PASSWORD
\i $sql_folder/create-roles.sql
SQL

# pgvector is not a trusted extension, so the superuser installs it before the first migration.
as_administrator --dbname="$database" --command='CREATE EXTENSION IF NOT EXISTS vector'
as_administrator --dbname="$database" --file="$sql_folder/database-privileges.sql"

echo "Axion Flow: roles $migrator_role and $app_role and database $database created."
