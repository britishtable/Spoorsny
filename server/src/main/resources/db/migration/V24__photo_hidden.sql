-- An admin can hide a reported photo: its owner keeps it, nobody else is shown it.
alter table photo add column hidden_at timestamptz;

-- The list of friends' hikes reads each friend's finished hikes, newest first.
create index hike_user_finished_idx on hike (user_id, finished_at desc)
    where finished_at is not null and deleted_at is null;
