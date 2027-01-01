#!/usr/bin/env bash
# Tries V34 (a hike has its own line) and V35 (and marks on it) on a copy of the live database, and says whether everything
# came through.
# docs/runbooks/hikes-merge-release.md says when to run it, and what to do with the answer.
#
#   export LIVE_HOST=...             the live database's host, so that this can refuse it
#   export WAY_BACK_HOST=...         the way-back branch's host, refused too (may be left out)
#   export TRIAL_DATABASE_URL=...    postgresql://user:password@host/database?sslmode=require
#   server/scripts/trial-migration.sh
#
# The address is read from the environment only: an argument can be read in the list of running programs.
# It changes the database it is given: V34 and V35 are applied to it, and a schema `trial` holds what was there before.
#
# Needs Docker (for psql) and a JDK (for Flyway, by the Maven wrapper: the version and files the server itself uses).
# Exit: 0 all seven checks say yes; 1 a check says no, or something failed; 2 refused, with nothing changed.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
from=33
to=35

refuse() { echo "Refused: $*" >&2; echo "Nothing was changed." >&2; exit 2; }
step() { printf '\n== %s\n' "$*"; }

# ---- which database ----

# Neon gives each branch two names, with and without -pooler: they are one database.
plain_host() { printf '%s' "$1" | tr 'A-Z' 'a-z' | sed -E 's/\.$//; s/^([^.]*)-pooler(\.|$)/\1\2/'; }
only_host() { [[ "$1" =~ ^[A-Za-z0-9.-]+$ ]]; }

[ -n "${LIVE_HOST:-}" ] || refuse "LIVE_HOST is not set, so the live database could not be told from a copy."
only_host "$LIVE_HOST" || refuse "LIVE_HOST must be a host name alone, with no user, password, port or path."
if [ -n "${WAY_BACK_HOST:-}" ]; then only_host "$WAY_BACK_HOST" || refuse "WAY_BACK_HOST must be a host name alone."; fi
[ -n "${TRIAL_DATABASE_URL:-}" ] || refuse "TRIAL_DATABASE_URL is not set."

# Read strictly: a second host, or a ?host= that overrides the first, must not get past the comparison.
address='^postgres(ql)?://([^:/@?#]+):([^:/@?#]+)@([A-Za-z0-9.-]+)(:([0-9]+))?/([A-Za-z0-9_-]+)(\?([^#]*))?$'
[[ "$TRIAL_DATABASE_URL" =~ $address ]] || refuse "TRIAL_DATABASE_URL is not of the form postgresql://user:password@host/database?sslmode=require"
user="${BASH_REMATCH[2]}" password="${BASH_REMATCH[3]}" host="${BASH_REMATCH[4]}" port="${BASH_REMATCH[6]:-5432}"
database="${BASH_REMATCH[7]}" options="${BASH_REMATCH[9]}"
sslmode=prefer
IFS='&' read -ra each <<<"$options"
for option in ${each[@]+"${each[@]}"}; do
  case "$option" in
    sslmode=*) sslmode="${option#sslmode=}" ;;
    channel_binding=*) ;;
    *) refuse "TRIAL_DATABASE_URL has a setting this script does not know: ${option%%=*}" ;;
  esac
done
[[ "$sslmode" =~ ^[a-z-]+$ ]] || refuse "TRIAL_DATABASE_URL has an sslmode this script does not know."
decoded() { local s="${1//\\/\\\\}"; printf '%b' "${s//%/\\x}"; }
user="$(decoded "$user")" password="$(decoded "$password")"

[ "$(plain_host "$host")" != "$(plain_host "$LIVE_HOST")" ] || refuse "$host is the live database."
if [ -n "${WAY_BACK_HOST:-}" ] && [ "$(plain_host "$host")" = "$(plain_host "$WAY_BACK_HOST")" ]; then
  refuse "$host is the way back, which must stay as it is."
fi
[ -n "${WAY_BACK_HOST:-}" ] || echo "Note: WAY_BACK_HOST is not set, so this can't tell whether it was given the way back. Set it if there is one."

# The answers below are about V34 and V35 alone.
newest="$(ls "$here"/../src/main/resources/db/migration | sed -nE 's/^V([0-9]+)__.*\.sql$/\1/p' | sort -n | tail -1)"
[ "$newest" = "$to" ] || refuse "the newest migration in this checkout is V$newest, and this script knows only V$to."

# ---- asking it ----

export PGHOST="$host" PGPORT="$port" PGUSER="$user" PGPASSWORD="$password" PGDATABASE="$database" PGSSLMODE="$sslmode"
sql() {
  local at="$PGHOST"
  # From inside a container, this computer has another name.
  case "$at" in localhost | 127.0.0.1) at=host.docker.internal ;; esac
  PGHOST="$at" docker run --rm -i --add-host=host.docker.internal:host-gateway \
    -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE \
    postgis/postgis:18-3.6 psql -X -qAt -v ON_ERROR_STOP=1 | tr -d '\r'
}

echo "Trial on database $database at $host"
history="$(sql <<<"select to_regclass('public.flyway_schema_history') is not null")" || refuse "the database could not be reached."
[ "$history" = t ] || refuse "it has no migration history, so it is not a copy of the live database."
at="$(sql <<<"select max(version::int) filter (where success) || ' ' || count(*) filter (where not success) from flyway_schema_history where version is not null")"
[ "${at#* }" = 0 ] || refuse "its history has a migration that failed."
[ "${at% *}" = "$from" ] || refuse "it stands at V${at% *}, not V$from: it is not a copy of the live database as it is now, or the trial has been run on it already."

step "Before (V$from)"
sql <"$here/trial-before.sql"

# ---- the migration, as the server runs it when it starts ----

step "The migration"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT
if ! (cd "$here/.." &&
  FLYWAY_URL="jdbc:postgresql://$host:$port/$database?sslmode=$sslmode" FLYWAY_USER="$user" FLYWAY_PASSWORD="$password" \
    ./mvnw -B org.flywaydb:flyway-maven-plugin:migrate -Dflyway.target="$to" \
    -Dflyway.locations=filesystem:src/main/resources/db/migration) >"$log" 2>&1; then
  tail -40 "$log"
  echo "The migration failed. Each runs in a transaction of its own, so the copy stands at the last that went through:"
  sql <<<"select 'V' || max(version::int) from flyway_schema_history where success" || true
  exit 1
fi
grep -E 'Migrating schema|Successfully applied' "$log" || true
sql <<<"select 'It took ' || sum(execution_time) || ' ms.' from flyway_schema_history where version::int > $from and success"

step "After (V$to)"
answers="$(sql <"$here/trial-after.sql")"
printf '%s\n' "$answers"
if [ "$(grep -c '^yes  ' <<<"$answers")" = 7 ] && ! grep -q '^no   ' <<<"$answers"; then
  printf '\nAll seven checks say yes.\n'
else
  printf '\nNOT GOOD: a check says no. Do not release.\n'
  exit 1
fi
