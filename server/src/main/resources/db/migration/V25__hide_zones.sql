-- "Hide the ends", so that where the line stops does not say where it was hidden from. Each person has a
-- zone for each place their tracks start or end: a circle whose centre is a random distance and direction
-- from the place, chosen once and kept. Every track with an end there is cut at that same circle.
-- docs/superpowers/specs/2026-12-24-hidden-zones-design.md has the numbers and the reasons.
--
--   offset   50 to 250 m, even over the area     the centre may be anywhere in about 19 hectares
--   reuse    within 150 m of the anchor           GPS scatter; the door one day and the gate the next
--   radius   700 m = 250 + 150 + 300              so 300 m around every end that uses it is always inside

create table hide_zone (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references app_user (id),
    anchor     geography(Point, 4326),              -- the true end it was made for: as private as the track, never
                                                    -- sent, and forgotten when no track of theirs uses the zone
    centre     geography(Point, 4326) not null,
    radius_m   double precision not null default 700,
    created_at timestamptz not null default now()
);

create index hide_zone_user_idx on hide_zone (user_id);

alter table track
    add column start_zone_id bigint references hide_zone (id),
    add column end_zone_id bigint references hide_zone (id);

create index track_start_zone_idx on track (start_zone_id);
create index track_end_zone_idx on track (end_zone_id);

-- A number from 0 up to 1 from the system's secure random source. random() will not do: its next values can
-- be worked out from enough of its earlier ones, and an offset can be seen at a place everyone knows.
create function hide_zone_random() returns double precision language sql volatile as $$
    select ('x' || left(replace(gen_random_uuid()::text, '-', ''), 12))::bit(48)::bigint / 281474976710656.0::double precision
$$;

-- The person's zone for a track end: the one the track has (keep) if it still serves, else their oldest that
-- does, else a new one. A zone whose anchor is forgotten serves any end it hides 300 m around.
create function hide_zone_for(person uuid, place geography, keep bigint) returns bigint language plpgsql volatile as $$
declare
    found_id bigint;
begin
    -- One at a time for each person, or two tracks from a new place could make a zone each.
    perform 1 from app_user where id = person for no key update;
    select z.id into found_id
    from hide_zone z
    where z.user_id = person
      and ST_DWithin(z.centre, place, z.radius_m - 300)
      and (z.anchor is null or ST_DWithin(z.anchor, place, 150))
    order by (z.id is not distinct from keep) desc, z.id
    limit 1;
    if found_id is null then
        insert into hide_zone (user_id, anchor, centre)
        values (person, place, ST_Project(place,
                sqrt(50.0 * 50.0 + hide_zone_random() * (250.0 * 250.0 - 50.0 * 50.0)),
                2 * pi() * hide_zone_random()))
        returning id into found_id;
    end if;
    return found_id;
end
$$;

-- Whenever a track's line is written, however it is written, its ends get their zones. If that fails the
-- track is still saved, without zones, and nobody but its owner is shown its line.
create function track_hide_zones() returns trigger language plpgsql as $$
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
            raise warning 'No hidden zones for track %: %', new.id, sqlerrm;
            new.start_zone_id := null;
            new.end_zone_id := null;
        end;
    end if;
    -- The zone itself stays, so a later track from there is cut where the earlier ones were.
    update hide_zone z set anchor = null
    where z.id in (old_start, old_end)
      and z.id is distinct from new.start_zone_id and z.id is distinct from new.end_zone_id
      and not exists (select 1 from track t where t.id <> new.id and t.start_zone_id = z.id)
      and not exists (select 1 from track t where t.id <> new.id and t.end_zone_id = z.id);
    return new;
end
$$;

create trigger track_hide_zones before insert or update of line on track
    for each row execute function track_hide_zones();

-- The tracks already here, oldest first, before this version of the server answers anyone.
do $$
declare
    id_of uuid;
begin
    for id_of in select id from track where line is not null and deleted_at is null order by user_id, added_at, id loop
        update track set line = line where id = id_of;
    end loop;
end
$$;
