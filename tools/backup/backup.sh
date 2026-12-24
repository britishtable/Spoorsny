#!/bin/sh
# One encrypted copy of the database. See docs/runbooks/backup-and-restore.md.
#
#   BACKUP_DATABASE_URL  postgresql://… of the database, unpooled
#   BACKUP_RECIPIENT     an age public key (age1…); only the owner's private key can open the copy
#   BACKUP_DEST          where it goes, as rclone names it (r2:spoorsny-backup/db, or a folder)
#   BACKUP_PING_URL      optional: asked for once the copy is safely there, so a missed night is noticed
set -eu
: "${BACKUP_DATABASE_URL:?}" "${BACKUP_RECIPIENT:?}" "${BACKUP_DEST:?}"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
name="spoorsny-$(date -u +%Y%m%dT%H%M%SZ).dump.age"

# To a file first: a pipe would hide a failed dump behind an encrypted half of one. The server uses only
# the public schema; neon_auth is Neon's own and may not be readable.
pg_dump --format=custom --no-owner --no-privileges --exclude-schema=neon_auth \
  --dbname="$BACKUP_DATABASE_URL" --file="$work/plain"
pg_restore --list "$work/plain" >/dev/null
age --encrypt --recipient "$BACKUP_RECIPIENT" --output "$work/$name" "$work/plain"
rclone copyto "$work/$name" "$BACKUP_DEST/$name"
rclone lsf "$BACKUP_DEST/$name" | grep -q "$name"
echo "stored $name, $(wc -c < "$work/$name") bytes"

if [ -n "${BACKUP_PING_URL:-}" ]; then wget -q -O /dev/null "$BACKUP_PING_URL"; fi
