#!/usr/bin/env bash
# The restore drill, on this machine alone: a database with some rows, the nightly backup of it, that copy
# restored into an empty database, and the server started on the result. Touches no live system.
#
#   (cd server && ./mvnw -q package -DskipTests) && tools/backup/drill.sh
#
# Needs Docker, curl and JDK 21 (JAVA_HOME). It removes everything it starts.
set -euo pipefail
# Git Bash on Windows rewrites paths in arguments; those for a container must stay as they are.
docker() { MSYS_NO_PATHCONV=1 command docker "$@"; }
here="$(cd "$(dirname "$0")" && pwd)"
jar="$(ls "$here"/../../server/target/server-*.jar | head -1)"
java="${JAVA_HOME:+$JAVA_HOME/bin/}java"
port="${DRILL_PORT:-18080}"
id="spoorsny-drill-$$"
work="$(mktemp -d)"
server_pid=""

cleanup() {
  [ -n "$server_pid" ] && kill "$server_pid" 2>/dev/null || true
  docker rm -f "$id-from" "$id-to" "$id-tool" >/dev/null 2>&1 || true
  docker network rm "$id" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
step() { printf '\n== %s\n' "$*"; }
native() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }

# A throwaway database. The server's own migrations make the schema, PostGIS included.
database() {
  docker run -d --name "$1" --network "$id" -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=drill \
    postgis/postgis:18-3.6 >/dev/null
  # Over TCP: the image answers on its socket alone while it is still setting itself up.
  for _ in $(seq 60); do docker exec "$1" pg_isready -q -h 127.0.0.1 && break; sleep 1; done
  docker exec "$1" createdb -h 127.0.0.1 -U postgres -T template0 spoorsny
}
sql() { docker exec -i -e PGPASSWORD=drill "$1" psql -h 127.0.0.1 -U postgres -d spoorsny -v ON_ERROR_STOP=1 -qAt; }

# Media and mail are left unset: nothing here can reach storage or send an email.
serve() {
  local db_port; db_port="$(docker port "$1" 5432/tcp | head -1 | sed 's/.*://')"
  KAAPSPOOR_JWT_SECRET="$(head -c 48 /dev/urandom | base64 | tr -d '\r\n')" \
  SPRING_DATASOURCE_URL="jdbc:postgresql://127.0.0.1:$db_port/spoorsny" \
  SPRING_DATASOURCE_USERNAME=postgres SPRING_DATASOURCE_PASSWORD=drill SERVER_PORT="$port" \
    "$java" -Xmx300m -XX:+UseSerialGC -jar "$(native "$jar")" >"$2" 2>&1 &
  server_pid=$!
  for _ in $(seq 120); do
    curl -fs "http://127.0.0.1:$port/actuator/health" >/dev/null 2>&1 && return
    kill -0 "$server_pid" 2>/dev/null || break
    sleep 1
  done
  tail -40 "$2"; echo "the server did not start"; exit 1
}
unserve() { kill "$server_pid"; wait "$server_pid" 2>/dev/null || true; server_pid=""; }

post() { curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "$2" "http://127.0.0.1:$port/api/v1/auth/$1"; }

# Every table's rows, counted and hashed: the same count of different rows is not a restore.
contents() {
  sql "$1" <<'SQL'
select format('select %L || '' '' || count(*) || '' '' || coalesce(md5(string_agg(t::text, '','' order by t::text)), ''-'') from public.%I t;',
  c.relname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'spatial_ref_sys' order by 1
\gexec
SQL
}

step "A database made by the server's own migrations, with some rows"
docker build -q -t spoorsny-backup "$(native "$here")" >/dev/null
docker network create "$id" >/dev/null
database "$id-from"
serve "$id-from" "$work/first.log"
registered="$(post register '{"email":"drill@example.com","password":"drill-password","displayName":"Drill"}')"
[ "$registered" = 201 ] || { echo "registering answered $registered"; exit 1; }
unserve
sql "$id-from" <<'SQL'
insert into app_user (id, email, display_name, created_at)
  select gen_random_uuid(), 'walker' || i || '@example.com', 'Walker ' || i, now() from generate_series(1, 200) i;
insert into track (id, user_id, name, source, added_at, distance_m, file_bytes, client_updated_at, revision, received_at, line)
  select gen_random_uuid(), id, 'Walk', 'RECORDED', now(), 100, 10, now(), 1, now(),
    ST_GeogFromText('MULTILINESTRING((18.40 -33.96, 18.41 -33.95))') from app_user;
insert into hike (id, user_id, title, notes, visibility, notes_visibility, client_updated_at, revision, received_at)
  select gen_random_uuid(), id, 'Über the ridge', 'It''s windy', 'FRIENDS', 'PRIVATE', now(), 1, now() from app_user;
insert into photo (id, user_id, hike_id, width, height, full_bytes, thumb_bytes, client_updated_at, revision, received_at, pin)
  select gen_random_uuid(), user_id, id, 1600, 1200, 10, 10, now(), 1, now(), ST_GeogFromText('POINT(18.41 -33.95)') from hike;
SQL
contents "$id-from" >"$work/before"

step "The nightly backup"
docker run --name "$id-tool" --network "$id" --entrypoint sh -d spoorsny-backup -c 'sleep 600' >/dev/null
docker exec "$id-tool" sh -c 'age-keygen -o /tmp/key 2>/dev/null && mkdir /tmp/copies'
docker exec -e BACKUP_DATABASE_URL="postgresql://postgres:drill@$id-from:5432/spoorsny" -e BACKUP_DEST=/tmp/copies \
  "$id-tool" sh -c 'BACKUP_RECIPIENT=$(age-keygen -y /tmp/key) backup.sh'

step "Restored into an empty database"
database "$id-to"
docker exec "$id-tool" sh -c 'age --decrypt --identity /tmp/key --output /tmp/plain /tmp/copies/*.dump.age'
docker exec "$id-tool" pg_restore --exit-on-error --no-owner --no-privileges --single-transaction \
  --dbname="postgresql://postgres:drill@$id-to:5432/spoorsny" /tmp/plain
contents "$id-to" >"$work/after"
diff "$work/before" "$work/after"
awk '{ printf "%-24s %s\n", $1, $2 }' "$work/after"
echo "every table has the same rows"

step "The server on the restored database"
serve "$id-to" "$work/second.log"
grep -E "Successfully validated|is up to date" "$work/second.log" | sed 's/.* : //'
signed_in="$(post login '{"email":"drill@example.com","password":"drill-password"}')"
echo "sign-in with the old password: $signed_in"
[ "$signed_in" = 200 ]
unserve

printf '\nThe drill passed.\n'
