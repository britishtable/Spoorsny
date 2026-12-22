-- A route's private planning notes and plan, one per person and route, kept on the account so a
-- new phone gets them back. Numbered 16: 11 to 15 are taken by branches still in flight.
alter table app_user add column note_revision bigint not null default 0;

create table route_note (
    user_id           uuid not null references app_user (id),
    route_id          text not null,                -- no FK: checked on write, as a retired id may be renamed
    notes             text not null default '',
    plan              jsonb,                        -- {approach?, main?, exit?, reversed}
    client_updated_at timestamptz not null,         -- LWW key, already clamped
    revision          bigint not null,              -- per-user, from app_user.note_revision
    received_at       timestamptz not null,
    primary key (user_id, route_id)
);

create index route_note_user_revision_idx on route_note (user_id, revision);
