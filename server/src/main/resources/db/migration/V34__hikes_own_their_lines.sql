-- One record for a walk. Until now it was two, a hike and a track, joined by hike.track_id. A hike now has its line
-- itself, and `track` becomes `own_route`: only lines no hike owns. No file in storage moves: a hike's file keeps
-- the key it has, by the old track's id, which is the hike's file_id.
-- docs/superpowers/specs/2026-12-30-hikes-and-routes-to-follow-design.md, "Moving what exists".
--
-- Which hike gets which line is the rule each phone moves its own copy by (app/src/lib/library/rule.ts and move.ts),
-- to the same ids; HikeLinesMigrationTest runs this on the phone's cases.

-- The server this one replaces may still be answering. Its writes lock the person first, then the hike or the track:
-- in that order here too, those under way finish and the next wait, and no track is written once the lines are shared out.
lock table app_user in exclusive mode;
lock table hike, track in access exclusive mode;

-- 1. What a hike has of its line.
alter table hike
    add column line            geography(MultiLineString, 4326),
    add column line_bbox       double precision[],
    add column line_source     text check (line_source in ('IMPORTED', 'RECORDED')),
    add column line_started_at timestamptz,
    add column line_ended_at   timestamptz,
    add column distance_m      double precision,
    add column ascent_m        integer,
    add column moving_s        integer,
    add column figures_mark    integer,             -- what the three above were measured on and how; null = not known, the least
    add column file_id         uuid,                -- the file is tracks/<user>/<file_id>.json.gz; null = no line on the account
    add column file_bytes      bigint not null default 0,
    add column start_zone_id   bigint references hide_zone (id),
    add column end_zone_id     bigint references hide_zone (id);

create index hike_start_zone_idx on hike (start_zone_id);
create index hike_end_zone_idx on hike (end_zone_id);

-- 2. Whose each line is. A track two hikes point at goes to the one walked first, one of no known day last; a hike made
-- for the track (it has the track's id) gives way to any other. Times as the app keeps them, to the millisecond.
create temporary table line_of on commit drop as
select distinct on (t.id) t.id as track_id, h.id as hike_id
from track t
join hike h on h.track_id = t.id and h.user_id = t.user_id
where t.deleted_at is null and h.deleted_at is null
order by t.id, (h.id = t.id),
         date_trunc('milliseconds', coalesce(h.started_at, h.hiked_on::timestamp at time zone 'Africa/Johannesburg')) nulls last, h.id;

-- A hike made for a recording has its id: with its link lost, the id still says whose the line is.
insert into line_of (track_id, hike_id)
select t.id, h.id
from track t
join hike h on h.id = t.id and h.user_id = t.user_id
where t.deleted_at is null and h.deleted_at is null and h.track_id is null and t.source = 'RECORDED'
  and not exists (select 1 from line_of l where l.track_id = t.id);

-- The name the app gave a recording nobody named, "Track 17 Dec 2026" and no other form, says what it is now. One the
-- hiker typed is left as it is.
create function pg_temp.named(name text, kind text) returns text language sql immutable as $$
    select regexp_replace(name, '^Track (?=([1-9]|[12][0-9]|3[01]) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec) [0-9]{4}$)', kind || ' ')
$$;

-- A recording no hike has becomes one, for its hiker alone to see, under its own id. Not one that cannot be read as a
-- walk (no times, or under two points, of which the app sends no line), nor one whose id a hike has already, deleted
-- or not: those stay, as routes to follow. It counts as written when the walk ended, so whatever the hiker wrote is later.
with made as (
    insert into hike (id, user_id, title, hiked_on, started_at, finished_at, visibility, notes_visibility, share_confirmed, hide_ends,
                      track_id, client_updated_at, revision, received_at)
    select t.id, t.user_id,
           left(pg_temp.named(t.name, 'Hike'), 120),
           (t.started_at at time zone 'Africa/Johannesburg')::date, t.started_at, t.ended_at, 'PRIVATE', 'PRIVATE', true, false,
           t.id, least(date_trunc('milliseconds', t.ended_at), now()), 0, now()
    from track t
    where t.deleted_at is null and t.source = 'RECORDED'
      and t.started_at is not null and t.ended_at is not null and t.line is not null
      and not exists (select 1 from line_of l where l.track_id = t.id)
      and not exists (select 1 from hike h where h.id = t.id)
    returning id
)
insert into line_of (track_id, hike_id) select id, id from made;

-- The hikes this changes, told to their owners' devices at the end. One that pointed at a track and gets no line is
-- told of too: a device may think that the line is that hike's.
create temporary table changed_hike on commit drop as
select id from hike where summary is not null or (track_id is not null and deleted_at is null)
union
select hike_id from line_of;

-- A hike made for a recording that another live hike of theirs points at, the track live or not, is the same walk twice.
-- The app never lists it, by the two track ids; those go, so it is deleted, and scrubbed as HikeService does. Only one
-- the hiker has done nothing with: a device may have made it, and listed it, before their own hike came from another.
-- One with anything in it stays, as a hike with no line. Its title was made with it, and says nothing.
create temporary table twin_hike on commit drop as
select h.id, h.user_id
from hike h
where h.deleted_at is null and h.track_id = h.id
  and exists (select 1 from hike o where o.user_id = h.user_id and o.track_id = h.id and o.id <> h.id and o.deleted_at is null)
  and h.notes = '' and h.description = '' and h.visibility = 'PRIVATE'
  and num_nonnulls(h.review_difficulty, h.review_enjoyment, h.review_safety, h.review_safety_note, h.review_navigation,
                   h.review_water, h.review_note) = 0
  and not exists (select 1 from photo p where p.hike_id = h.id and p.deleted_at is null)
  and not exists (select 1 from comment c where c.target_type = 'HIKE' and c.target_id = h.id)
  and not exists (select 1 from reaction r where r.target_type = 'HIKE' and r.target_id = h.id);

update hike h
set deleted_at = now(), received_at = now(), title = '', hiked_on = null, started_at = null, finished_at = null, plan = null,
    summary = null, route_first = false
from twin_hike w
where w.id = h.id;

-- The places it ticked go with it, as when any hike is deleted: the other hike has its own.
update visit v
set deleted_at = now(), client_updated_at = now(), received_at = now(), revision = u.visit_revision + x.n
from (select v.id, row_number() over (partition by v.user_id order by v.revision, v.id) as n
      from visit v join twin_hike w on w.id = v.hike_id where v.deleted_at is null) x,
     app_user u
where v.id = x.id and u.id = v.user_id;

update app_user u
set visit_revision = m.top
from (select user_id, max(revision) as top from visit group by user_id) m
where m.user_id = u.id and m.top > u.visit_revision;

-- The zones go with the line, so that it is cut where it was: made anew, they would be other circles.
update hike h
set line = t.line, line_bbox = t.bbox, line_source = t.source, line_started_at = t.started_at, line_ended_at = t.ended_at,
    file_id = t.id, file_bytes = t.file_bytes, start_zone_id = t.start_zone_id, end_zone_id = t.end_zone_id,
    distance_m = t.distance_m, ascent_m = t.ascent_m, moving_s = t.moving_s, figures_mark = t.terrain
from line_of l join track t on t.id = l.track_id
where h.id = l.hike_id;

-- A number of a summary, which is the app's own and was never looked into here: null unless it is one from 0 to most.
create function pg_temp.figure(of jsonb, most integer) returns numeric language sql immutable as $$
    select case when jsonb_typeof(of) = 'number' then case when of::numeric between 0 and most then of::numeric end end
$$;

-- One set of figures: the summary's, unless the line's were measured better. No mark is less than any. Those of a
-- hike with no line have none. A climb or moving time that the summary lacks stays the line's: null is not a better one.
update hike h
set distance_m = s.distance_m, ascent_m = coalesce(round(s.ascent_m), h.ascent_m), moving_s = coalesce(round(s.moving_s), h.moving_s),
    figures_mark = case when h.file_id is not null then s.mark end
from (select id,
             pg_temp.figure(summary -> 'actual' -> 'distanceM', 5000000) as distance_m,
             pg_temp.figure(summary -> 'actual' -> 'ascentM', 100000) as ascent_m,
             pg_temp.figure(summary -> 'actual' -> 'movingS', 2592000) as moving_s,
             pg_temp.figure(summary -> 'actual' -> 'terrain', 10000) as mark
      from hike where summary is not null) s
where s.id = h.id
  and (h.file_id is null or (s.distance_m is not null and coalesce(s.mark, -1) >= coalesce(h.figures_mark, -1)));

drop function pg_temp.figure(jsonb, integer);

-- The summary keeps what is said nowhere else: how long the walk took, and stood still.
update hike
set summary = jsonb_set(summary, '{actual}',
        (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(summary -> 'actual') where key in ('elapsedS', 'stoppedS')))
where jsonb_typeof(summary -> 'actual') = 'object';

-- 3. A line a hike has is nowhere else.
delete from track t using line_of l where t.id = l.track_id;

-- 4. V31's rule that whatever changes the line friends get makes its picture stale, on the hike's own line.
drop trigger hike_map_picture_stale on hike;
drop trigger hike_map_picture_stale on track;
drop trigger hike_map_picture_gone on track;
drop function hike_map_picture_of_track();

-- A hike that is only renamed may be written with the same line again: that changes nothing.
create trigger hike_map_picture_stale after update on hike for each row
    when (old.hide_ends is distinct from new.hide_ends
          or ST_AsBinary(old.line) is distinct from ST_AsBinary(new.line)
          or old.start_zone_id is distinct from new.start_zone_id
          or old.end_zone_id is distinct from new.end_zone_id
          or old.user_id is distinct from new.user_id
          or old.deleted_at is distinct from new.deleted_at)
    execute function hike_map_picture_of_hike();

create or replace function hike_map_picture_of_zone() returns trigger language plpgsql as $$
begin
    update hike_map_picture p set stale = true
    from hike h
    where h.user_id = new.user_id and new.id in (h.start_zone_id, h.end_zone_id) and p.hike_id = h.id and not p.stale;
    return null;
end
$$;

-- 5. V25's rule, on hikes. Whenever a hike's line is written, however it is written, its ends get their zones. If that
-- fails the hike is still saved, without zones, and nobody but its owner is shown its line.
drop trigger track_hide_zones on track;
drop function track_hide_zones();

create function hike_hide_zones() returns trigger language plpgsql as $$
declare
    old_start bigint;
    old_end bigint;
    line geometry := new.line::geometry;
begin
    if tg_op = 'UPDATE' then
        old_start := old.start_zone_id;
        old_end := old.end_zone_id;
    end if;
    new.start_zone_id := null;
    new.end_zone_id := null;
    if line is not null and not ST_IsEmpty(line) then
        begin
            new.start_zone_id := hide_zone_for(new.user_id,
                    ST_StartPoint(ST_GeometryN(line, 1))::geography, old_start);
            new.end_zone_id := hide_zone_for(new.user_id,
                    ST_EndPoint(ST_GeometryN(line, ST_NumGeometries(line)))::geography, old_end);
        exception when others then
            raise warning 'No hidden zones for hike %: %', new.id, sqlerrm;
            new.start_zone_id := null;
            new.end_zone_id := null;
        end;
    end if;
    -- The zone itself stays, so a later hike from there is cut where the earlier ones were.
    update hide_zone z set anchor = null
    where z.id in (old_start, old_end)
      and z.id is distinct from new.start_zone_id and z.id is distinct from new.end_zone_id
      and not exists (select 1 from hike h where h.id <> new.id and h.start_zone_id = z.id)
      and not exists (select 1 from hike h where h.id <> new.id and h.end_zone_id = z.id);
    return new;
end
$$;

create trigger hike_hide_zones before insert or update of line on hike
    for each row execute function hike_hide_zones();

-- 6. What is left of `track` is the hiker's alone, and is shown to nobody: it has no zones, and no times of its own.
alter table track rename to own_route;
alter table own_route
    drop column start_zone_id,
    drop column end_zone_id,
    drop column started_at,
    drop column ended_at,
    drop column moving_s;
alter table own_route rename constraint track_pkey to own_route_pkey;
alter table own_route rename constraint track_user_id_fkey to own_route_user_id_fkey;
alter table own_route rename constraint track_source_check to own_route_source_check;
alter index track_user_revision_idx rename to own_route_user_revision_idx;

update own_route set name = pg_temp.named(name, 'Route') where name <> pg_temp.named(name, 'Route');
drop function pg_temp.named(text, text);

-- As when a line goes: where a zone's hikes truly start is forgotten once it has none.
update hide_zone z set anchor = null
where z.anchor is not null
  and not exists (select 1 from hike h where h.start_zone_id = z.id)
  and not exists (select 1 from hike h where h.end_zone_id = z.id);

-- 7. The old link, and one hike to a file from here on.
alter table hike drop column track_id;
create unique index hike_file_idx on hike (user_id, file_id) where file_id is not null and deleted_at is null;

-- 8. A new revision for each hike changed or made, or a device past its cursor would never be sent the lines.
update hike h
set revision = u.hike_revision + x.n
from (select c.id, row_number() over (partition by h.user_id order by h.revision, h.id) as n
      from changed_hike c join hike h on h.id = c.id) x,
     app_user u
where h.id = x.id and u.id = h.user_id;

update app_user u
set hike_revision = m.top
from (select user_id, max(revision) as top from hike group by user_id) m
where m.user_id = u.id and m.top > u.hike_revision;

-- Lines are drawn in another colour from here on: every stored picture is drawn again.
update hike_map_picture set stale = true where not stale;
