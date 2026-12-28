-- A finished hike's map, drawn once by its owner's app from the line their friends get, and shown in place of a
-- photo. It is not a photo: it has a table of its own, so nothing that counts, lists or limits photos sees it.
-- docs/superpowers/specs/2026-12-28-hike-map-picture-design.md
create table hike_map_picture (
    hike_id      uuid primary key references hike (id) on delete cascade,
    user_id      uuid not null references app_user (id) on delete cascade,
    file_id      uuid not null unique,              -- new for every upload; the file is maps/<user>/<file_id>
    stamp        text not null,                     -- of the line it was drawn from (SharedLines)
    stale        boolean not null default false,    -- the line may have changed since: never shown again
    content_type text not null check (content_type in ('image/jpeg', 'image/webp')),
    width        integer not null,
    height       integer not null,
    bytes        bigint not null,
    received_at  timestamptz not null
);

create index hike_map_picture_user_idx on hike_map_picture (user_id);

-- "Show the route first": the map picture leads the hike's photos.
alter table hike add column route_first boolean not null default false;

-- Whatever changes the line friends get makes the picture stale in the same transaction, however it is written.
-- The server then deletes the row and its file. If it does not, the daily sweep takes the file.
create function hike_map_picture_of_hike() returns trigger language plpgsql as $$
begin
    update hike_map_picture set stale = true where hike_id = new.id and not stale;
    return null;
end
$$;

create trigger hike_map_picture_stale after update on hike for each row
    when (old.hide_ends is distinct from new.hide_ends
          or old.track_id is distinct from new.track_id
          or old.user_id is distinct from new.user_id
          or old.deleted_at is distinct from new.deleted_at)
    execute function hike_map_picture_of_hike();

create function hike_map_picture_of_track() returns trigger language plpgsql as $$
begin
    update hike_map_picture p set stale = true
    from hike h
    where h.user_id = old.user_id and h.track_id = old.id and p.hike_id = h.id and not p.stale;
    return null;
end
$$;

-- A track that is only renamed is written with the same line again: that changes nothing.
create trigger hike_map_picture_stale after update on track for each row
    when (ST_AsBinary(old.line) is distinct from ST_AsBinary(new.line)
          or old.start_zone_id is distinct from new.start_zone_id
          or old.end_zone_id is distinct from new.end_zone_id
          or old.user_id is distinct from new.user_id
          or old.deleted_at is distinct from new.deleted_at)
    execute function hike_map_picture_of_track();

create trigger hike_map_picture_gone after delete on track for each row
    execute function hike_map_picture_of_track();

create function hike_map_picture_of_zone() returns trigger language plpgsql as $$
begin
    update hike_map_picture p set stale = true
    from hike h join track t on t.id = h.track_id
    where h.user_id = new.user_id and new.id in (t.start_zone_id, t.end_zone_id) and p.hike_id = h.id and not p.stale;
    return null;
end
$$;

create trigger hike_map_picture_stale after update on hide_zone for each row
    when (ST_AsBinary(old.centre) is distinct from ST_AsBinary(new.centre)
          or old.radius_m is distinct from new.radius_m
          or old.user_id is distinct from new.user_id)
    execute function hike_map_picture_of_zone();
