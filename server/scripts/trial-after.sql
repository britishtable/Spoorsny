-- What is there after V34, and five checks against what trial-before.sql kept. Each says yes or no.

-- Where each line is now: on a hike, or a route to follow.
create temporary view placed as
select file_id as id, user_id, deleted_at, line, file_bytes, start_zone_id, end_zone_id, true as on_hike from hike where file_id is not null
union all
select id, user_id, deleted_at, line, file_bytes, null, null, false from own_route;

select format('%8s  %s', n, what) from (values
    (1, (select count(*) from hike where deleted_at is null), 'live hikes'),
    (2, (select count(*) from hike h where not exists (select 1 from trial.hike b where b.id = h.id)), 'of them made for a recording that had none'),
    (3, (select count(*) from hike where deleted_at is null and line is not null), 'live hikes with a line'),
    (4, (select count(*) from trial.hike b join trial.track t on t.id = b.track_id and t.user_id = b.user_id join hike h on h.id = b.id
         where b.deleted_at is null and t.deleted_at is null and h.deleted_at is null and h.file_id is null),
        'live hikes whose line went to another hike on the same recording'),
    (5, (select count(*) from own_route where deleted_at is null), 'live routes to follow'),
    (6, (select count(*) from hike where deleted_at is not null), 'deleted hikes'),
    (7, (select count(*) from own_route where deleted_at is not null), 'deleted routes to follow'),
    (8, (select count(*) from hide_zone), 'hide zones'),
    (9, (select (select coalesce(sum(file_bytes), 0) from hike) + (select coalesce(sum(file_bytes), 0) from own_route)), 'bytes in files')
) as c (i, n, what) order by i;

select '';

select case when ok then 'yes  ' else 'no   ' end || what from (values
    -- With its words, day and who sees it as they were. Only an empty duplicate may go, and only while the other hike is there.
    (1, not exists (
        select 1 from trial.hike b
        where b.deleted_at is null
          and not exists (
              select 1 from hike h
              where h.id = b.id and h.deleted_at is null
                and (h.user_id, h.route_id, h.title, h.description, h.notes, h.hiked_on, h.started_at, h.finished_at, h.visibility, h.notes_visibility, h.hide_ends)
                    is not distinct from
                    (b.user_id, b.route_id, b.title, b.description, b.notes, b.hiked_on, b.started_at, b.finished_at, b.visibility, b.notes_visibility, b.hide_ends))
          and not (exists (select 1 from trial.twin w where w.id = b.id and not w.used)
                   and exists (select 1 from trial.hike o join hike h on h.id = o.id
                               where o.track_id = b.id and o.user_id = b.user_id and o.id <> b.id and h.deleted_at is null))),
        '1. no live hike is lost'),
    -- In one place exactly, its owner's, with the very line it had; and one that was deleted still is.
    (2, not exists (
        select 1 from trial.track t
        where (select count(*) from placed p where p.id = t.id) <> 1
           or not exists (select 1 from placed p where p.id = t.id and p.user_id = t.user_id
                          and (p.deleted_at is null) = (t.deleted_at is null)
                          and ST_AsBinary(p.line) is not distinct from ST_AsBinary(t.line)))
        and not exists (select 1 from placed p where not exists (select 1 from trial.track t where t.id = p.id)),
        '2. every track is a hike''s line, a hike made for it, or a route to follow'),
    (3, not exists (
        select 1 from placed p join trial.track t on t.id = p.id
        where p.on_hike and (p.start_zone_id, p.end_zone_id) is distinct from (t.start_zone_id, t.end_zone_id))
        and not exists (
        select 1 from trial.hide_zone b left join hide_zone z on z.id = b.id
        where (z.user_id, ST_AsBinary(z.centre), z.radius_m) is distinct from (b.user_id, ST_AsBinary(b.centre), b.radius_m)),
        '3. every moved line has the hide zones it had, and they are where they were'),
    (4, not exists (
        select 1 from placed p join trial.track t on t.id = p.id where p.file_bytes is distinct from t.file_bytes)
        and (select coalesce(sum(file_bytes), 0) from trial.track)
            = (select (select coalesce(sum(file_bytes), 0) from hike) + (select coalesce(sum(file_bytes), 0) from own_route)),
        '4. the files'' bytes are the same'),
    (5, not exists (select 1 from hike where line is not null and file_id is null),
        '5. no hike has a line and no file')
) as c (i, ok, what) order by i;
