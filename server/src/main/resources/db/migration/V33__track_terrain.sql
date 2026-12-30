-- Which edition of the map's terrain a track's figures were measured on, and how, as the app that measured them says
-- (TrackDtos): its devices use it to put right figures from older terrain and never the other way round. Null on every track so far.
alter table track add column terrain integer;
