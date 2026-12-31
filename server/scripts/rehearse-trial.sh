#!/usr/bin/env bash
# Rehearses trial-migration.sh on this computer alone: a throwaway database at V33 with the moving rule's cases in it,
# then what the script must refuse, the trial itself, and proof that each of its five checks can say no.
# Touches no live system, and removes the container it starts.
#
#   server/scripts/rehearse-trial.sh
#
# Needs Docker and a JDK.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
box="$(docker run -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=rehearsal postgis/postgis:18-3.6)"
out="$(mktemp)"
trap 'docker rm -f "$box" >/dev/null; rm -f "$out"; echo; echo "Removed the container ${box:0:12}."' EXIT
step() { printf '\n######## %s\n' "$*"; }
fail() { echo "THE REHEARSAL FAILED: $*"; exit 1; }
port="$(docker port "$box" 5432/tcp | head -1 | sed 's/.*://' | tr -d '\r')"
sql() { docker exec -i -e PGPASSWORD=rehearsal "$box" psql -h 127.0.0.1 -U postgres -d "$1" -X -qAt -v ON_ERROR_STOP=1 | tr -d '\r'; }

step "A database at V33 with the cases in it (container ${box:0:12})"
# Over TCP: the image answers on its socket alone while it is still setting itself up.
for _ in $(seq 60); do docker exec "$box" pg_isready -q -h 127.0.0.1 && break; sleep 1; done
sql postgres <<<'create database copy template template0'
(cd "$here/.." && FLYWAY_URL="jdbc:postgresql://127.0.0.1:$port/copy" FLYWAY_USER=postgres FLYWAY_PASSWORD=rehearsal \
  ./mvnw -B org.flywaydb:flyway-maven-plugin:migrate -Dflyway.target=33 \
  -Dflyway.locations=filesystem:src/main/resources/db/migration) >"$out" 2>&1 || { tail -40 "$out"; fail "V1 to V33 did not run"; }
grep 'Successfully applied' "$out"
{
  printf 'create schema seed; create table seed.cases as select $cases$'
  cat "$here/../src/test/resources/moving-rule/cases.json"
  printf '$cases$::jsonb as cases;\n'
  cat "$here/trial-seed.sql"
} | sql copy
sql postgres <<<'create database empty template template0'

at="postgresql://postgres:rehearsal@127.0.0.1:$port"
# refused <what it is> <what it must say> VAR=value...
refused() {
  local what="$1" says="$2" code=0
  shift 2
  echo "-- $what"
  env -u LIVE_HOST -u WAY_BACK_HOST -u TRIAL_DATABASE_URL "$@" "$here/trial-migration.sh" >"$out" 2>&1 || code=$?
  cat "$out"
  [ "$code" = 2 ] && grep -q "$says" "$out" || fail "it was not refused (exit $code)"
  if grep -qE 'rehearsal|s3cret' "$out"; then fail "it printed the password"; fi
}

step "What it refuses"
live=ep-live-1.eu-central-1.aws.neon.tech
refused "LIVE_HOST not set" "LIVE_HOST is not set" TRIAL_DATABASE_URL="$at/copy"
refused "LIVE_HOST is a whole address" "a host name alone" LIVE_HOST="postgresql://u:s3cret@$live/neondb" TRIAL_DATABASE_URL="$at/copy"
refused "the live host" "is the live database" LIVE_HOST="$live" TRIAL_DATABASE_URL="postgresql://u:s3cret@$live/neondb?sslmode=require"
refused "the live host by its other name" "is the live database" LIVE_HOST="$live" \
  TRIAL_DATABASE_URL="postgresql://u:s3cret@EP-live-1-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
refused "the live host behind another" "does not know: host" LIVE_HOST="$live" TRIAL_DATABASE_URL="postgresql://u:s3cret@127.0.0.1/neondb?host=$live"
refused "the way back" "is the way back" LIVE_HOST="$live" WAY_BACK_HOST=127.0.0.1 TRIAL_DATABASE_URL="$at/copy"
refused "a database with no history" "no migration history" LIVE_HOST="$live" TRIAL_DATABASE_URL="$at/empty"
[ "$(sql copy <<<"select max(version::int) from flyway_schema_history")" = 33 ] || fail "a refusal changed the database"

step "The trial"
export LIVE_HOST="$live" TRIAL_DATABASE_URL="$at/copy"
"$here/trial-migration.sh" || fail "the trial did not say yes"

step "Run again on the same database"
refused "already migrated" "it stands at V34, not V33" LIVE_HOST="$live" TRIAL_DATABASE_URL="$at/copy"

step "Each check can say no"
# can_say_no <check> <damage>: done, checked and undone in one transaction.
can_say_no() {
  echo "-- $2"
  { echo "begin; $2;"; cat "$here/trial-after.sql"; echo "rollback;"; } | sql copy >"$out"
  grep -E '^(yes|no) ' "$out"
  grep -q "^no   $1\." "$out" || fail "check $1 did not notice"
}
can_say_no 1 "update hike set deleted_at = now() where title = 'With friends'"
can_say_no 1 "update hike set notes = '' where notes <> ''"
can_say_no 2 "delete from own_route where id = (select id from own_route where deleted_at is null limit 1)"
can_say_no 3 "update hike set start_zone_id = end_zone_id where title = 'With friends'"
can_say_no 3 "update hide_zone set radius_m = 1 where id = (select min(id) from hide_zone)"
can_say_no 4 "update hike set file_bytes = file_bytes + 1 where title = 'With friends'"
can_say_no 5 "update hike set file_id = null where title = 'With friends'"

printf '\nThe rehearsal went as it should.\n'
