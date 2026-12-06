#!/usr/bin/env bash
# Restore drill: back up DATABASE_URL, restore it into a throwaway database on the same server,
# compare row counts for every table, then drop the throwaway database. Run it regularly
# (e.g. monthly) — a backup that has never been restored is not a backup.
#
#   DATABASE_URL=… scripts/restore-drill.sh
set -euo pipefail
umask 077
: "${DATABASE_URL:?DATABASE_URL must be set}"
WORK="$(mktemp -d)"
DRILL_DB="restore_drill_$(date +%s)"
ADMIN_URL="$(printf '%s' "$DATABASE_URL" | sed -E 's#/[^/?]+(\?|$)#/postgres\1#')"
DRILL_URL="$(printf '%s' "$DATABASE_URL" | sed -E "s#/[^/?]+(\\?|\$)#/$DRILL_DB\\1#")"
cleanup() { psql "$ADMIN_URL" -qc "drop database if exists $DRILL_DB" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

BACKUP_DIR="$WORK" STORAGE_DRIVER=none "$(dirname "$0")/backup.sh" >/dev/null
DIR="$(find "$WORK" -mindepth 1 -maxdepth 1 -type d | head -1)"
psql "$ADMIN_URL" -qc "create database $DRILL_DB" >/dev/null
"$(dirname "$0")/restore.sh" "$DIR" --target="$DRILL_URL" --yes >/dev/null

counts() {
  psql "$1" -At -c "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1" |
    while read -r t; do printf '%s %s\n' "$t" "$(psql "$1" -At -c "select count(*) from \"$t\"")"; done
  # The database guards (payment and role triggers) must come back too.
  psql "$1" -At -c "select 'trigger ' || tgrelid::regclass || '.' || tgname from pg_trigger where not tgisinternal order by 1"
}
counts "$DATABASE_URL" > "$WORK/source.txt"
counts "$DRILL_URL" > "$WORK/restored.txt"
TABLES="$(grep -vc '^trigger ' "$WORK/source.txt")"
TRIGGERS="$(grep -c '^trigger ' "$WORK/source.txt" || true)"
if diff -u "$WORK/source.txt" "$WORK/restored.txt"; then
  echo "restore drill passed: $TABLES tables with identical row counts, $TRIGGERS guard triggers restored"
else
  echo "restore drill FAILED: row counts differ" >&2
  exit 1
fi
