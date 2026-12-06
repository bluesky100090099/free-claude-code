#!/usr/bin/env bash
# Restore a backup made by backup.sh into a database (and, for local storage, a directory).
#
#   scripts/restore.sh <backup dir> --target=<postgres URL> [--storage-dir=<dir>] --yes
#
# The target database's existing objects are dropped and replaced. Restore into a NEW, empty
# database first and check it (scripts/restore-drill.sh does this automatically), then point
# the application at it. Encrypted backups (*.gpg) must be decrypted first with gpg.
set -euo pipefail

DIR="${1:?usage: restore.sh <backup dir> --target=<url> [--storage-dir=<dir>] --yes}"
shift
TARGET="" STORAGE_DIR="" YES=""
for a in "$@"; do
  case "$a" in
    --target=*) TARGET="${a#--target=}" ;;
    --storage-dir=*) STORAGE_DIR="${a#--storage-dir=}" ;;
    --yes) YES=1 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done
[ -n "$TARGET" ] || { echo "--target=<postgres URL> is required" >&2; exit 2; }
[ -f "$DIR/database.dump" ] || { echo "$DIR/database.dump not found (decrypt *.gpg first)" >&2; exit 2; }

(cd "$DIR" && sha256sum --check --quiet SHA256SUMS) || { echo "checksum verification failed" >&2; exit 1; }

# Show where it goes, without the password.
SAFE_TARGET="$(printf '%s' "$TARGET" | sed -E 's#(://[^:/@]+):[^@]*@#\1:***@#')"
echo "restoring $DIR into $SAFE_TARGET"
[ -n "$YES" ] || { echo "add --yes to confirm (existing objects in the target are replaced)" >&2; exit 2; }

pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error --dbname="$TARGET" "$DIR/database.dump"

if [ -n "$STORAGE_DIR" ] && [ -f "$DIR/storage.tar.gz" ]; then
  mkdir -p "$STORAGE_DIR"
  tar -C "$STORAGE_DIR" -xzf "$DIR/storage.tar.gz"
fi
echo "restore finished"
