-- Where on its recording a hike starts and ends. The line, its times and box, and the figures are that part's; the file
-- still has the whole recording, for its owner alone. A mark that is null is the recording's own end, and bounds nothing.
-- part_moved_at is when the hiker last moved either: null for a hike whose marks never were.
alter table hike
    add column part_from timestamptz,
    add column part_to timestamptz,
    add column part_moved_at timestamptz,
    add constraint hike_part_whole check (part_moved_at is not null or (part_from is null and part_to is null)),
    add constraint hike_part_order check (part_from < part_to),
    add constraint hike_line_in_part check (line_started_at >= part_from and line_ended_at <= part_to);
