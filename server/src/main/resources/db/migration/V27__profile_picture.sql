-- A profile picture: the id of the account's one picture, whose file is avatars/<user>/<avatar_id> in the
-- media bucket. Null: none, and the person shows as their initials.
alter table app_user add column avatar_id uuid;
-- A link to a picture names the picture, not the person. Not unique: the ids are made up on people's devices.
create index app_user_avatar_idx on app_user (avatar_id) where avatar_id is not null;

-- An admin took a reported person's picture away. Unlike HIDDEN, there is nothing to put back.
alter table content_report drop constraint content_report_resolution_check;
alter table content_report add constraint content_report_resolution_check
    check (resolution in ('HIDDEN', 'DISMISSED', 'PICTURE_REMOVED'));
