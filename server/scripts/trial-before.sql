-- What is there before V34, counted and kept for trial-after.sql to compare with. For a copy of the live database only.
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
    (10, (select count(*) from trial.twin where used), 'duplicate hikes with something in them, which V34 keeps')
) as c (i, n, what) order by i;
