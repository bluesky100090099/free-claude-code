#!/usr/bin/env bash
# Database (and local file) backup. Run from cron or the host's scheduler, on a trusted machine:
#
#   DATABASE_URL=… BACKUP_DIR=/secure/backups scripts/backup.sh
#
# Writes BACKUP_DIR/<UTC timestamp>/ with:
#   database.dump    pg_dump custom format (schema + data, no owners/privileges)
#   storage.tar.gz   only with STORAGE_DRIVER=local: the private files (generated previews skipped)
#   SHA256SUMS       checksums, checked by restore.sh
# With BACKUP_GPG_RECIPIENT set, every file is encrypted to that public key and the plaintext removed.
# Backups older than BACKUP_RETENTION_DAYS (default 30) are deleted.
# For STORAGE_DRIVER=s3, protect files with bucket versioning + lifecycle rules (docs/OPERATIONS.md);
# this script does not copy the bucket.
set -euo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL must be set}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-30}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_DIR/$STAMP"
mkdir -p "$OUT"

pg_dump --format=custom --no-owner --no-privileges --file="$OUT/database.dump" "$DATABASE_URL"

if [ "${STORAGE_DRIVER:-local}" = "local" ]; then
  SRC="${STORAGE_LOCAL_DIR:-./storage}"
  if [ -d "$SRC" ]; then
    tar -C "$SRC" --exclude='./previews' -czf "$OUT/storage.tar.gz" .
  fi
fi

(cd "$OUT" && sha256sum -- * > SHA256SUMS)

if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  for f in "$OUT"/*; do
    gpg --batch --yes --trust-model always --recipient "$BACKUP_GPG_RECIPIENT" --output "$f.gpg" --encrypt "$f"
    rm -f "$f"
  done
fi

find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime "+$RETENTION" -exec rm -rf {} +
echo "backup written: $OUT"
