-- OSM's "Nursery Ravine" (osm-7057849) left the route list when the guide's Skeleton Gorge page was
-- split and its Nursery Ravine took the OSM route's place. Hikes (with their reviews) and reports
-- saved on the old id move to the new one. The app reads the old id the same way (former-ids.ts).
-- Nothing changes where no row is on the old id.
--
-- Flyway runs before the route index loads, so the new route may not have a row yet: it is copied
-- from the old one for the foreign key, and the loader then refreshes it from the index.
insert into route (id, title, area, location, location_source, graded, retired_at, updated_at)
select 'table-mountain--newlands-east--nursery-ravine', title, area, location, location_source, graded, null, now()
from route
where id = 'osm-7057849'
  and (exists (select 1 from hike where route_id = 'osm-7057849')
       or exists (select 1 from report where route_id = 'osm-7057849'))
on conflict (id) do nothing;

update hike set route_id = 'table-mountain--newlands-east--nursery-ravine' where route_id = 'osm-7057849';
update report set route_id = 'table-mountain--newlands-east--nursery-ravine' where route_id = 'osm-7057849';
