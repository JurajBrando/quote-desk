#!/bin/sh
# Puts a nightly database copy back. Stop the service first. Usage: scripts/restore.sh /data 2027-01-31
set -eu
umask 077
[ $# -eq 2 ] || { echo "Usage: scripts/restore.sh DATA_FOLDER YYYY-MM-DD"; exit 1; }
D="$1"; F="$D/backups/quotedesk-$2.db"
[ -f "$F" ] || { echo "No such backup: $F"; ls "$D/backups"; exit 1; }
S="$D/before-restore-$(date +%Y%m%d-%H%M%S)"; mkdir "$S"
for x in quotedesk.db quotedesk.db-wal quotedesk.db-shm; do [ ! -f "$D/$x" ] || mv "$D/$x" "$S/"; done
cp "$F" "$D/quotedesk.db"; chown --reference="$F" "$D/quotedesk.db" "$S" 2>/dev/null || true
echo "Restored $F. The previous database is in $S. Start the service again."
