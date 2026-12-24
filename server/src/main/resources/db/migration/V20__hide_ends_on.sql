-- "Hide the ends" is on unless the hiker turns it off (M4). Every live hike that had it off gets it on,
-- under a new revision so phones pull the change; the trimming itself is built later. The server knows no
-- landmarks, so the 300 m rule (off when both ends are at a route end or a written place) is the phone's.
alter table hike alter column hide_ends set default true;

update hike h
set hide_ends = true, revision = u.hike_revision + x.n
from (select id, row_number() over (partition by user_id order by revision, id) as n
      from hike where not hide_ends and deleted_at is null) x,
     app_user u
where h.id = x.id and u.id = h.user_id;

update app_user u
set hike_revision = m.top
from (select user_id, max(revision) as top from hike group by user_id) m
where m.user_id = u.id and m.top > u.hike_revision;
