-- Fills a database at V33 for rehearse-trial.sh: the cases the phone and HikeLinesMigrationTest are tried on, from
-- seed.cases, each a person of its own with the ids that test gives them; then one person with what the cases lack.
create table seed.name as
select n - 1 as number, name, format('%s-0000-4000-8000-%s', lpad(to_hex(n - 1), 8, '0'),
        lpad(to_hex(row_number() over (partition by n order by name collate "C") - 1), 12, '0'))::uuid as id
from (select distinct n, name from seed.cases, jsonb_array_elements(cases) with ordinality as c (c, n), lateral (
        select h ->> 'id' from jsonb_array_elements(c -> 'hikes') h
        union select h ->> 'trackId' from jsonb_array_elements(c -> 'hikes') h where h ->> 'trackId' is not null
        union select t ->> 'id' from jsonb_array_elements(c -> 'tracks') t
        union select jsonb_array_elements_text(c -> 'tombstones')) as names (name)) x;

create table seed.a_case as
select n - 1 as number, c, format('%s-0000-4000-9000-000000000000', lpad(to_hex(n - 1), 8, '0'))::uuid as person
from seed.cases, jsonb_array_elements(cases) with ordinality as c (c, n);

insert into app_user (id, email, display_name, created_at, hike_revision)
select person, person || '@example.com', 'M', now(), 40 from seed.a_case;

insert into hike (id, user_id, visibility, notes_visibility, title, hiked_on, started_at, finished_at, track_id, summary, client_updated_at,
                  deleted_at, revision, received_at)
select i.id, s.person, 'PRIVATE', 'PRIVATE', h ->> 'title', (h ->> 'date')::date, (h ->> 'startedAt')::timestamptz, (h ->> 'finishedAt')::timestamptz,
       t.id, nullif(h -> 'summary', 'null'), (h ->> 'updatedAt')::timestamptz, case when (h ->> 'deleted')::boolean then now() end, 7, now()
from seed.a_case s, jsonb_array_elements(c -> 'hikes') h
join seed.name i on i.name = h ->> 'id' left join seed.name t on t.name = h ->> 'trackId' and t.number = i.number
where i.number = s.number;

insert into hike (id, user_id, visibility, notes_visibility, client_updated_at, deleted_at, revision, received_at)
select i.id, s.person, 'PRIVATE', 'PRIVATE', now(), now(), 7, now()
from seed.a_case s, jsonb_array_elements_text(c -> 'tombstones') x join seed.name i on i.name = x where i.number = s.number;

insert into track (id, user_id, name, source, added_at, started_at, ended_at, distance_m, ascent_m, moving_s, line, file_bytes, terrain,
                   client_updated_at, deleted_at, revision, received_at)
select i.id, s.person, t ->> 'name', t ->> 'source', (t ->> 'addedAt')::timestamptz, (t ->> 'startedAt')::timestamptz, (t ->> 'endedAt')::timestamptz,
       (t ->> 'distanceM')::double precision, (t ->> 'ascentM')::numeric, (t ->> 'movingS')::numeric,
       case when (t ->> 'hasLine')::boolean then ST_GeogFromText('MULTILINESTRING((18.4 -34, 18.41 -34))') end,
       10, (t ->> 'terrain')::integer, now(), case when (t ->> 'deleted')::boolean then now() end, 1, now()
from seed.a_case s, jsonb_array_elements(c -> 'tracks') t join seed.name i on i.name = t ->> 'id' where i.number = s.number;

-- The one person more: a reviewed hike friends see, with better figures of its own than its track's; one whose track's are better;
-- an imported line of another place; a recording with no line; a duplicate with nothing in it and one with notes; one whose better
-- figures have no climb; and one friends see that lost its link to its recording, so that they see no line.
insert into app_user (id, email, display_name, created_at, hike_revision)
values ('ffffffff-0000-4000-9000-000000000000', 'more@example.com', 'M', now(), 40);
insert into track (id, user_id, name, source, added_at, started_at, ended_at, distance_m, ascent_m, moving_s, line, file_bytes, terrain, client_updated_at, revision, received_at)
select format('ffffffff-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid, 'ffffffff-0000-4000-9000-000000000000', 'A track', source, now(),
       '2026-12-01T08:00:00Z', '2026-12-01T10:00:00Z', 3000 + n, 20 + n, 7200 + n, ST_GeogFromText(line), 1000 + n, 103, now(), 1, now()
from (values (1, 'RECORDED', 'MULTILINESTRING((19.1 -33.5, 19.15 -33.52))'), (2, 'IMPORTED', 'MULTILINESTRING((20.1 -33.2, 20.2 -33.3))'),
             (3, 'RECORDED', null), (4, 'RECORDED', 'MULTILINESTRING((19.1 -33.5, 19.2 -33.6))'),
             (5, 'RECORDED', 'MULTILINESTRING((21.1 -33.5, 21.2 -33.6))'), (6, 'RECORDED', 'MULTILINESTRING((22.1 -33.5, 22.2 -33.6))'),
             (7, 'RECORDED', 'MULTILINESTRING((23.1 -33.5, 23.2 -33.6))')) as t (n, source, line);
insert into hike (id, user_id, visibility, notes_visibility, title, notes, hiked_on, track_id, client_updated_at, revision, received_at)
select id::uuid, 'ffffffff-0000-4000-9000-000000000000', visibility, 'PRIVATE', title, notes, '2026-12-01', track_id::uuid, now(), 7, now()
from (values ('ffffffff-0000-4000-a000-000000000001', 'FRIENDS', 'With friends', '', 'ffffffff-0000-4000-8000-000000000001'),
             ('ffffffff-0000-4000-a000-000000000004', 'PRIVATE', 'One walk', '', 'ffffffff-0000-4000-8000-000000000004'),
             ('ffffffff-0000-4000-8000-000000000004', 'PRIVATE', 'Hike', '', 'ffffffff-0000-4000-8000-000000000004'),
             ('ffffffff-0000-4000-a000-000000000005', 'PRIVATE', 'Another walk', '', 'ffffffff-0000-4000-8000-000000000005'),
             ('ffffffff-0000-4000-8000-000000000005', 'PRIVATE', 'Hike', 'Saw a klipspringer', 'ffffffff-0000-4000-8000-000000000005'),
             ('ffffffff-0000-4000-a000-000000000006', 'PRIVATE', 'No climb', '', 'ffffffff-0000-4000-8000-000000000006'),
             ('ffffffff-0000-4000-8000-000000000007', 'FRIENDS', 'Link lost', '', null))
     as h (id, visibility, title, notes, track_id);
update hike set plan = '{"main": "a", "reversed": false}', review_note = 'Muddy', review_enjoyment = 4,
    summary = '{"version": 1, "actual": {"distanceM": 5000, "ascentM": 300.4, "movingS": 6000, "elapsedS": 9000, "stoppedS": 3000, "terrain": 203}}'
where title = 'With friends';
update hike set summary = '{"version": 1, "actual": {"distanceM": 4000, "ascentM": 200, "movingS": 5000, "elapsedS": 8000, "stoppedS": 3000, "terrain": 3}}'
where title = 'One walk';
update hike set summary = '{"version": 1, "actual": {"distanceM": 6000, "ascentM": null, "movingS": 6500, "elapsedS": 8000, "stoppedS": 1500, "terrain": 203}}'
where title = 'No climb';

-- Three walks of theirs that "ended earlier" split from the recording, each on a day of its own: one private, which their phone
-- will join; one friends see, which stays split; and one that shares ten minutes of its two hours with a recording, another walk.
insert into track (id, user_id, name, source, added_at, started_at, ended_at, distance_m, ascent_m, moving_s, line, file_bytes, terrain, client_updated_at, revision, received_at)
select format('ffffffff-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid, 'ffffffff-0000-4000-9000-000000000000', 'A longer track', 'RECORDED', now(),
       started::timestamptz, ended::timestamptz, 9000, 300, 10000, ST_GeogFromText('MULTILINESTRING((24.1 -33.5, 24.2 -33.6))'), 1000 + n, 103, now(), 1, now()
from (values (11, '2026-11-07T06:00:00+02:00', '2026-11-07T09:30:00+02:00'), (12, '2026-11-14T06:00:00+02:00', '2026-11-14T09:30:00+02:00'),
             (13, '2026-11-21T07:50:00+02:00', '2026-11-21T11:00:00+02:00')) as t (n, started, ended);
insert into hike (id, user_id, visibility, notes_visibility, title, hiked_on, started_at, finished_at, client_updated_at, revision, received_at)
select format('ffffffff-0000-4000-a000-%s', lpad(n::text, 12, '0'))::uuid, 'ffffffff-0000-4000-9000-000000000000', visibility, 'PRIVATE', title, day::date,
       (day || 'T06:00:00+02:00')::timestamptz, (day || 'T08:00:00+02:00')::timestamptz, now(), 7, now()
from (values (11, 'PRIVATE', 'Split', '2026-11-07'), (12, 'FRIENDS', 'Split, with friends', '2026-11-14'), (13, 'PRIVATE', 'The walk before', '2026-11-21'))
     as h (n, visibility, title, day);

set client_min_messages = warning;
drop schema seed cascade;
