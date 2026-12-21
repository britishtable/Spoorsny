alter table app_user add column track_revision bigint not null default 0;
alter table app_user add column default_hike_visibility text not null default 'FRIENDS'
    check (default_hike_visibility in ('PRIVATE', 'FRIENDS', 'PUBLIC'));

create table track (
    id                uuid primary key,             -- client-generated
    user_id           uuid not null references app_user (id),
    name              text not null,
    source            text not null check (source in ('IMPORTED', 'RECORDED')),
    added_at          timestamptz not null,
    started_at        timestamptz,
    ended_at          timestamptz,
    distance_m        double precision not null,
    ascent_m          integer,
    moving_s          integer,
    bbox              double precision[],
    line              geography(MultiLineString, 4326),
    file_bytes        bigint not null,
    client_updated_at timestamptz not null,         -- LWW key, already clamped
    deleted_at        timestamptz,
    revision          bigint not null,              -- per-user, from app_user.track_revision
    received_at       timestamptz not null
);

create index track_user_revision_idx on track (user_id, revision);

alter table hike alter column route_id drop not null;
alter table hike add column title text not null default '',
    add column description text not null default '',
    add column hide_ends boolean not null default false,
    add column track_id uuid;                       -- no FK: a hike may arrive before its track

update hike set notes_visibility = 'PRIVATE';
