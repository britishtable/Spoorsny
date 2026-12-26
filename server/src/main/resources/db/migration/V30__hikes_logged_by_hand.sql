-- A hike logged by hand has no start and no finish time, and until now nobody but its owner was shown one, whatever
-- they chose: the app told them so. From here on it is shown as they choose, but only once they have chosen knowing
-- that. This is that choice. False for every hike already here, and for one written by an app from before this.
-- It says nothing about a hike with a start and a finish time, which is shown by its visibility alone.
alter table hike add column share_confirmed boolean not null default false;
