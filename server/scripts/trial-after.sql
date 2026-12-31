-- What is there after V34, and six checks against what trial-before.sql kept. Each says yes or no.

-- Where each line is now: on a hike, or a route to follow.
create temporary view placed as
select file_id as id, id as hike_id, user_id, deleted_at, line, file_bytes, start_zone_id, end_zone_id from hike where file_id is not null
union all
select id, null, user_id, deleted_at, line, file_bytes, null, null from own_route;

-- A number of a summary, as V34 reads it: null unless it is one from 0 to most.
create function pg_temp.figure(of jsonb, most integer) returns numeric language sql immutable as $$
    select case when jsonb_typeof(of) = 'number' then case when of::numeric between 0 and most then of::numeric end end
$$;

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
    (9, (select (select coalesce(sum(file_bytes), 0) from hike) + (select coalesce(sum(file_bytes), 0) from own_route)), 'bytes in files, by the sizes recorded in the database')
) as c (i, n, what) order by i;

select '';

select case when ok then 'yes  ' else 'no   ' end || what from (values
    -- With all it held: its words, review, plan, day and who sees it. Only the columns V34 is there to change may differ, and
    -- of the summary only the figures that moved out of it. An empty duplicate alone may go, and only while the other hike is there.
    (1, not exists (
        select 1 from trial.hike b
        where b.deleted_at is null
          and not exists (
              select 1 from hike h,
                   lateral (select to_jsonb(b) - array['track_id', 'summary', 'revision', 'received_at'] as was, to_jsonb(h) as is_now) x
              where h.id = b.id and h.deleted_at is null
                and x.was = (select jsonb_object_agg(k, x.is_now -> k) from jsonb_object_keys(x.was) k)
                and case when jsonb_typeof(b.summary -> 'actual') = 'object'
                         then h.summary - 'actual' = b.summary - 'actual'
                              and h.summary -> 'actual' = (select coalesce(jsonb_object_agg(key, value), '{}')
                                                           from jsonb_each(b.summary -> 'actual') where key in ('elapsedS', 'stoppedS'))
                         else h.summary is not distinct from b.summary end)
          and not (exists (select 1 from trial.twin w where w.id = b.id and not w.used)
                   and exists (select 1 from trial.hike o join hike h on h.id = o.id
                               where o.track_id = b.id and o.user_id = b.user_id and o.id <> b.id and h.deleted_at is null))),
        '1. no live hike is lost, and each still says what it said'),
    -- In one place exactly, its owner's, with the very line it had; and one that was deleted still is. A hike that has it is one
    -- that pointed at it, or has its id: made for it, now or by the app. None that a live hike pointed at is left as a route.
    (2, not exists (
        select 1 from trial.track t
        where (select count(*) from placed p where p.id = t.id) <> 1
           or not exists (select 1 from placed p where p.id = t.id and p.user_id = t.user_id
                          and (p.deleted_at is null) = (t.deleted_at is null)
                          and ST_AsBinary(p.line) is not distinct from ST_AsBinary(t.line)
                          and (p.hike_id is null or p.hike_id = t.id
                               or exists (select 1 from trial.hike b where b.id = p.hike_id and b.track_id = t.id)))
           or (t.deleted_at is null
               and exists (select 1 from placed p where p.id = t.id and p.hike_id is null)
               and exists (select 1 from trial.hike b where b.track_id = t.id and b.user_id = t.user_id and b.deleted_at is null)))
        and not exists (select 1 from placed p where not exists (select 1 from trial.track t where t.id = p.id)),
        '2. every track is its own hike''s line, a hike made for it, or a route to follow'),
    (3, not exists (
        select 1 from placed p join trial.track t on t.id = p.id
        where p.hike_id is not null and (p.start_zone_id, p.end_zone_id) is distinct from (t.start_zone_id, t.end_zone_id))
        and not exists (
        select 1 from trial.hide_zone b left join hide_zone z on z.id = b.id
        where (z.user_id, ST_AsBinary(z.centre), z.radius_m) is distinct from (b.user_id, ST_AsBinary(b.centre), b.radius_m)),
        '3. every moved line has the hide zones it had, and they are where they were'),
    (4, not exists (
        select 1 from placed p join trial.track t on t.id = p.id where p.file_bytes is distinct from t.file_bytes)
        and (select coalesce(sum(file_bytes), 0) from trial.track)
            = (select (select coalesce(sum(file_bytes), 0) from hike) + (select coalesce(sum(file_bytes), 0) from own_route)),
        '4. the files'' sizes recorded in the database are the same'),
    (5, not exists (select 1 from hike where line is not null and file_id is null),
        '5. no hike has a line and no file'),
    -- The figures are the track's, unless the hike's own summary had ones measured as well or better: then those, and the
    -- track's climb or moving time where the summary has none.
    (6, not exists (
        select 1
        from hike h join trial.track t on t.id = h.file_id left join trial.hike b on b.id = h.id,
             lateral (select b.summary -> 'actual' as a) s,
             lateral (select pg_temp.figure(a -> 'distanceM', 5000000)::double precision as distance_m, pg_temp.figure(a -> 'ascentM', 100000) as ascent_m,
                             pg_temp.figure(a -> 'movingS', 2592000) as moving_s, pg_temp.figure(a -> 'terrain', 10000) as mark) f
        where (h.line_started_at, h.line_ended_at) is distinct from (t.started_at, t.ended_at)
           or (h.distance_m, h.ascent_m, h.moving_s, h.figures_mark) is distinct from
              (case when f.distance_m is not null and coalesce(f.mark, -1) >= coalesce(t.terrain, -1)
                    then row (f.distance_m, coalesce(round(f.ascent_m)::integer, t.ascent_m), coalesce(round(f.moving_s)::integer, t.moving_s), f.mark::integer)
                    else row (t.distance_m, t.ascent_m, t.moving_s, t.terrain) end)),
        '6. every moved line has its times, distance, climb and moving time')
) as c (i, ok, what) order by i;
