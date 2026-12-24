-- "Been here": the landmarks a hiker can tick, and the visits (ticks) themselves.

alter table app_user add column visit_revision bigint not null default 0;

create table landmark (
    id         text primary key,                    -- '<region>/<slug>', from the site's landmark index
    region     text not null,
    name       text not null,
    kind       text not null,
    location   geography(Point, 4326) not null,
    retired_at timestamptz,
    updated_at timestamptz not null
);

create index landmark_location_idx on landmark using gist (location);

create table visit (
    id                uuid primary key,             -- the phone's for a by-hand visit, the server's for a hike's
    user_id           uuid not null references app_user (id),
    landmark_id       text not null references landmark (id),
    hike_id           uuid references hike (id),    -- null: ticked by hand
    visited_on        text,                         -- by hand only: 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD'
    description       text not null default '',     -- by hand only
    visibility        text check (visibility in ('PRIVATE', 'FRIENDS', 'PUBLIC')),   -- by hand only; a hike's visit follows its hike
    unticked          boolean not null default false,  -- a hike's visit its owner removed: kept so a recompute doesn't bring it back
    hidden_at         timestamptz,
    client_updated_at timestamptz not null,
    deleted_at        timestamptz,
    revision          bigint not null,              -- per-user, from app_user.visit_revision
    received_at       timestamptz not null,
    check ((hike_id is null) = (visibility is not null))
);

create unique index visit_hike_landmark_idx on visit (hike_id, landmark_id) where hike_id is not null;
create unique index visit_hand_landmark_idx on visit (user_id, landmark_id) where hike_id is null and deleted_at is null;
create index visit_user_revision_idx on visit (user_id, revision);

-- A photo belongs to a hike or to a by-hand visit, never both and never neither.
alter table photo alter column hike_id drop not null;
alter table photo add column visit_id uuid references visit (id);
alter table photo add constraint photo_one_parent check ((hike_id is null) <> (visit_id is null));
create index photo_visit_idx on photo (visit_id);
