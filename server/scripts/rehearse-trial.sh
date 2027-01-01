#!/usr/bin/env bash
# Rehearses trial-migration.sh on this computer alone: a throwaway database at V33 with the moving rule's cases in it,
# then what the script must refuse, the trial itself, and proof that each of its seven checks can say no.
# Touches no live system, and removes the container it starts.
#
#   server/scripts/rehearse-trial.sh
#
# Needs Docker and a JDK.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# Written in an address as not%2Fto%2Fbe%2Fseen: the script has to read it right, and never print it.
password=not/to/be/seen
box="$(docker run -d -p 127.0.0.1::5432 -e POSTGRES_PASSWORD="$password" postgis/postgis:18-3.6)"
out="$(mktemp)"
trap 'docker rm -f "$box" >/dev/null; rm -f "$out"; echo; echo "Removed the container ${box:0:12}."' EXIT
step() { printf '\n######## %s\n' "$*"; }
fail() { echo "THE REHEARSAL FAILED: $*"; exit 1; }
port="$(docker port "$box" 5432/tcp | head -1 | sed 's/.*://' | tr -d '\r')"
sql() { docker exec -i -e PGPASSWORD="$password" "$box" psql -h 127.0.0.1 -U postgres -d "$1" -X -qAt -v ON_ERROR_STOP=1 | tr -d '\r'; }

step "A database at V33 with the cases in it (container ${box:0:12})"
# Over TCP: the image answers on its socket alone while it is still setting itself up.
for _ in $(seq 60); do docker exec "$box" pg_isready -q -h 127.0.0.1 && break; sleep 1; done
sql postgres <<<'create database copy template template0'
(cd "$here/.." && FLYWAY_URL="jdbc:postgresql://127.0.0.1:$port/copy" FLYWAY_USER=postgres FLYWAY_PASSWORD="$password" \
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

at="postgresql://postgres:not%2Fto%2Fbe%2Fseen@127.0.0.1:$port"
no_password() { if grep -qE 'not(/|%2F)to(/|%2F)be|s3cret' "$out"; then fail "it printed the password"; fi; }
# refused <what it is> <what it must say> VAR=value...
refused() {
  local what="$1" says="$2" code=0
  shift 2
  echo "-- $what"
  env -u LIVE_HOST -u WAY_BACK_HOST -u TRIAL_DATABASE_URL "$@" "$here/trial-migration.sh" >"$out" 2>&1 || code=$?
  cat "$out"
  [ "$code" = 2 ] && grep -q "$says" "$out" || fail "it was not refused (exit $code)"
  no_password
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
"$here/trial-migration.sh" 2>&1 | tee "$out" || fail "the trial did not say yes"
no_password
echo "(The password is nowhere in that.)"
# The seed has one of each.
grep -qE '^ +1  shared hikes that would show others a line' "$out" || fail "it did not count the shared hike that would gain a line"
grep -qE '^ +1  hikes with better figures of their own that lack' "$out" || fail "it did not count the hike whose figures have a gap"
# One of each in the seed, and five more private ones in the cases: 4, 24, both of 25, and 26. Those that share only minutes
# are in neither: one in the seed, and case 20.
grep -qE '^ +6  private hikes that their owner.s phone will join' "$out" || fail "it did not count the private hikes that will be joined"
grep -qE '^ +1  shared hikes that stay split from their recording' "$out" || fail "it did not count the shared hike that stays split"

step "Run again on the same database"
refused "already migrated" "it stands at V35, not V33" LIVE_HOST="$live" TRIAL_DATABASE_URL="$at/copy"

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
can_say_no 1 "update hike set review_note = null where title = 'With friends'"
can_say_no 1 "update hike set plan = null where title = 'With friends'"
can_say_no 1 "update hike set summary = summary - 'version' where title = 'With friends'"
# Two hikes of one person, each with the other's line and all that goes with it. No trigger, so that nothing else differs.
can_say_no 2 "drop index hike_file_idx; set local session_replication_role = replica;
  update hike h set (file_id, line, line_bbox, line_source, line_started_at, line_ended_at, distance_m, ascent_m, moving_s, figures_mark, file_bytes, start_zone_id, end_zone_id)
    = (o.file_id, o.line, o.line_bbox, o.line_source, o.line_started_at, o.line_ended_at, o.distance_m, o.ascent_m, o.moving_s, o.figures_mark, o.file_bytes, o.start_zone_id, o.end_zone_id)
  from hike o where (h.title, o.title) in (('With friends', 'Another walk'), ('Another walk', 'With friends'))"
# A line taken from the hike that had it, and left as a route to follow, whole.
can_say_no 2 "insert into own_route (id, user_id, name, source, added_at, distance_m, ascent_m, line, file_bytes, client_updated_at, revision, received_at)
  select file_id, user_id, 'A track', line_source, now(), distance_m, ascent_m, line, file_bytes, now(), 1, now() from hike where title = 'One walk';
  update hike set file_id = null, line = null, file_bytes = 0 where title = 'One walk'"
can_say_no 3 "update hike set start_zone_id = end_zone_id where title = 'With friends'"
can_say_no 3 "update hide_zone set radius_m = 1 where id = (select min(id) from hide_zone)"
can_say_no 4 "update hike set file_bytes = file_bytes + 1 where title = 'With friends'"
can_say_no 5 "update hike set file_id = null where title = 'With friends'"
can_say_no 6 "update hike set distance_m = 3001, ascent_m = 21, moving_s = 7201, figures_mark = 103 where title = 'With friends'"
can_say_no 6 "update hike set moving_s = moving_s + 1 where title = 'One walk'"
can_say_no 6 "update hike set ascent_m = null where title = 'No climb'"
can_say_no 6 "update hike set line_started_at = null where title = 'With friends'"
can_say_no 7 "update hike set part_moved_at = now() where title = 'With friends'"

printf '\nThe rehearsal went as it should.\n'
