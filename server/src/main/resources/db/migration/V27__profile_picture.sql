-- A profile picture: the id of the account's one picture, whose file is avatars/<user>/<avatar_id> in the
-- media bucket. Null: none, and the person shows as their initials.
alter table app_user add column avatar_id uuid;
