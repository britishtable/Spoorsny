alter table app_user add column photo_revision bigint not null default 0;

create table photo (
    id                uuid primary key,             -- client-generated
    user_id           uuid not null references app_user (id),
    hike_id           uuid not null references hike (id),
    description       text not null default '',
    taken_at          timestamptz,
    pin               geography(Point, 4326),
    pin_along_m       double precision,             -- metres along the hike's track, for trimming hidden ends
    width             integer not null,
    height            integer not null,
    full_bytes        bigint not null,
    thumb_bytes       bigint not null,
    client_updated_at timestamptz not null,         -- LWW key, already clamped
    deleted_at        timestamptz,
    revision          bigint not null,              -- per-user, from app_user.photo_revision
    received_at       timestamptz not null
);

create index photo_user_revision_idx on photo (user_id, revision);
create index photo_hike_idx on photo (hike_id);
