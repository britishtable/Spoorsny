-- "Hide the ends" is off for a new hike unless its owner turns it on. Only the column's default changes: a hike
-- that hides its ends goes on hiding them until its owner says otherwise.
alter table hike alter column hide_ends set default false;
