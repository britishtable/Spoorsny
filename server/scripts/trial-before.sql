-- What is there before V34 and V35, counted and kept for trial-after.sql to compare with. For a copy of the live database only.
set client_min_messages = warning;
begin;
drop schema if exists trial cascade;
create schema trial;
create table trial.hike as table public.hike;
create table trial.track as table public.track;
create table trial.hide_zone as table public.hide_zone;

-- A hike the app made for a recording that the hiker's own hike has too: the same walk twice, and never listed.
-- V34 deletes one with nothing in it, and keeps any other.
create table trial.twin as
select h.id, h.user_id,
       h.notes <> '' or h.description <> '' or h.visibility <> 'PRIVATE'
       or num_nonnulls(h.review_difficulty, h.review_enjoyment, h.review_safety, h.review_safety_note, h.review_navigation,
                       h.review_water, h.review_note) > 0
       or exists (select 1 from photo p where p.hike_id = h.id and p.deleted_at is null)
       or exists (select 1 from comment c where c.target_type = 'HIKE' and c.target_id = h.id)
       or exists (select 1 from reaction r where r.target_type = 'HIKE' and r.target_id = h.id) as used
from hike h
where h.deleted_at is null and h.track_id = h.id
  and exists (select 1 from hike o where o.user_id = h.user_id and o.track_id = h.id and o.id <> h.id and o.deleted_at is null);
commit;

-- A number of a summary, as V34 reads it: null unless it is one from 0 to most.
create function pg_temp.figure(of jsonb, most integer) returns numeric language sql immutable as $$
    select case when jsonb_typeof(of) = 'number' then case when of::numeric between 0 and most then of::numeric end end
$$;

select format('%8s  %s', n, what) from (values
    (1, (select count(*) from hike where deleted_at is null), 'live hikes'),
    (2, (select count(*) from track where deleted_at is null and source = 'RECORDED'), 'live tracks, recorded'),
    (3, (select count(*) from track where deleted_at is null and source = 'IMPORTED'), 'live tracks, imported'),
    (4, (select count(*) from track t where deleted_at is null and exists
            (select 1 from hike h where h.track_id = t.id and h.user_id = t.user_id and h.deleted_at is null)), 'live tracks a live hike points at'),
    (5, (select count(*) from hike where deleted_at is not null), 'deleted hikes'),
    (6, (select count(*) from track where deleted_at is not null), 'deleted tracks'),
    (7, (select count(*) from hide_zone), 'hide zones'),
    (8, (select coalesce(sum(file_bytes), 0) from track), 'bytes in files, by the sizes recorded in the database'),
    (9, (select count(*) from trial.twin where not used), 'duplicate hikes with nothing in them, which V34 deletes'),
    (10, (select count(*) from trial.twin where used), 'duplicate hikes with something in them, which V34 keeps'),
    -- Their link to the recording was lost, and V34 gives it back by the id: friends would see a line they don't see now.
    (11, (select count(*) from hike h join track t on t.id = h.id and t.user_id = h.user_id
          where h.deleted_at is null and t.deleted_at is null and h.track_id is null and t.source = 'RECORDED' and t.line is not null
            and h.visibility <> 'PRIVATE'
            and not exists (select 1 from hike o where o.track_id = t.id and o.user_id = t.user_id and o.deleted_at is null)),
        'shared hikes that would show others a line they do not show now'),
    -- Of two hikes on one track both are counted, though only one gets the line.
    (12, (select count(*)
          from hike h
          join track t on t.user_id = h.user_id and (t.id = h.track_id or (h.track_id is null and t.id = h.id and t.source = 'RECORDED')),
               lateral (select h.summary -> 'actual' as a) s
          where h.deleted_at is null and t.deleted_at is null
            and pg_temp.figure(a -> 'distanceM', 5000000) is not null
            and coalesce(pg_temp.figure(a -> 'terrain', 10000), -1) >= coalesce(t.terrain, -1)
            and ((pg_temp.figure(a -> 'ascentM', 100000) is null and t.ascent_m is not null)
                 or (pg_temp.figure(a -> 'movingS', 2592000) is null and t.moving_s is not null))),
        'hikes with better figures of their own that lack a climb or moving time, which V34 fills from the track')
) as c (i, n, what) order by i;
