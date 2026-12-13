#!/usr/bin/env bash
# RETIRED: backups are now set up in the app, under Configurações › Backup, and install.sh no
# longer installs this script or its cron entry. The file stays only for installs that still run
# a copy of it (an old /usr/local/sbin/axion-flow-backup): nothing here removes or changes those.
# Nightly encrypted backup of Axion Flow with the bundled PostgreSQL
# (docker-compose.bundled-postgres.yml): the database and the uploaded files (`rr-files`).
# Each is piped straight into age, so nothing unencrypted touches the disk, and the server holds
# only the public key: it can write backups but never read them. The private key and .env live
# in the company's password manager, never next to the backups (docs/self-hosting.md,
# "Backups of the bundled PostgreSQL").
#
# Install it as root, outside the app folder, so `git pull` never changes what root runs:
#   install -m 700 -o root -g root deploy/backup.sh /usr/local/sbin/axion-flow-backup
# and run it every night from /etc/cron.d/axion-flow-backup:
#   30 2 * * * root /usr/local/sbin/axion-flow-backup >>/var/log/axion-flow-backup.log 2>&1
set -euo pipefail
umask 077

app_folder=${AXION_FLOW_DIR:-/opt/axion-flow}
backup_folder=${AXION_FLOW_BACKUP_DIR:-/var/backups/axion-flow}
recipients=${AXION_FLOW_BACKUP_RECIPIENTS:-/etc/axion-flow/backup-recipient.txt}
day=$(date +%F)

compose() {
  docker compose --project-directory "$app_folder" "$@"
}

# Each file is written under a temporary name and renamed once complete, so a failed night never
# leaves a file that looks like a good backup.
trap 'rm -f "$backup_folder"/*.partial' EXIT

database="$backup_folder/rr-$day.dump.age"
compose exec -T --user postgres db pg_dump --format=custom rr |
  age --encrypt --recipients-file "$recipients" >"$database.partial"
mv "$database.partial" "$database"

files="$backup_folder/rr-files-$day.tgz.age"
compose exec -T api tar --create --gzip --file=- --directory=/var/lib/rr/files . |
  age --encrypt --recipients-file "$recipients" >"$files.partial"
mv "$files.partial" "$files"

# Two weeks here; the off-server copy keeps the history.
find "$backup_folder" -name '*.age' -mtime +14 -delete
echo "$(date --iso-8601=seconds) backup written: $database, $files"
