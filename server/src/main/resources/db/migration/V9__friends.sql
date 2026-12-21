create extension if not exists unaccent;
alter table app_user add column searchable boolean not null default false,
    add column friends_intro_seen boolean not null default false,
    add column hidden_at timestamptz;
alter table hike add column hidden_at timestamptz;
create table friendship (
    user_a uuid not null references app_user (id), user_b uuid not null references app_user (id),
    created_at timestamptz not null, primary key (user_a, user_b), check (user_a < user_b));
create index friendship_b_idx on friendship (user_b);
create table friend_request (
    id uuid primary key, from_user uuid not null references app_user (id),
    to_user uuid not null references app_user (id), created_at timestamptz not null,
    declined_at timestamptz, cancelled_at timestamptz,
    unique (from_user, to_user), check (from_user <> to_user));
create index friend_request_to_idx on friend_request (to_user);
create table user_block (
    blocker uuid not null references app_user (id), blocked uuid not null references app_user (id),
    created_at timestamptz not null, primary key (blocker, blocked), check (blocker <> blocked));
create index user_block_blocked_idx on user_block (blocked);
create table friend_invite (
    id uuid primary key, user_id uuid not null references app_user (id),
    token_hash bytea not null unique, expires_at timestamptz not null, created_at timestamptz not null);
create index friend_invite_user_idx on friend_invite (user_id);
create table content_report (
    id uuid primary key, reporter_id uuid references app_user (id),
    target_type text not null check (target_type in ('USER','HIKE','VISIT','PHOTO','COMMENT')),
    target_id uuid not null, target_user_id uuid references app_user (id),
    reason text not null check (reason in ('SPAM','ABUSE','PHOTO','LOCATION','OTHER')),
    note text not null default '', created_at timestamptz not null,
    resolved_at timestamptz, resolution text check (resolution in ('HIDDEN','DISMISSED')),
    unique (reporter_id, target_type, target_id));
