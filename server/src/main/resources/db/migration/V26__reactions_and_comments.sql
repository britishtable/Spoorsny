-- "Well done" and comments on what somebody has shared. Each names its target by type and id, as content_report
-- does, so there is no foreign key to it: SocialCleanup removes them with the hike, the account or the friendship
-- they belong to. target_user_id is whose hike it is. VISIT is for later (plan 5c).
create table reaction (
    id uuid primary key,
    user_id uuid not null references app_user (id),
    target_type text not null check (target_type in ('HIKE', 'VISIT')),
    target_id uuid not null,
    target_user_id uuid not null references app_user (id),
    kind text not null default 'WELL_DONE' check (kind in ('WELL_DONE')),
    created_at timestamptz not null,
    unique (user_id, target_type, target_id)
);
create index reaction_target_idx on reaction (target_type, target_id);
create index reaction_target_user_idx on reaction (target_user_id, created_at);

create table comment (
    id uuid primary key,
    user_id uuid not null references app_user (id),
    target_type text not null check (target_type in ('HIKE', 'VISIT')),
    target_id uuid not null,
    target_user_id uuid not null references app_user (id),
    body text not null,
    created_at timestamptz not null,
    edited_at timestamptz,
    hidden_at timestamptz
);
create index comment_target_idx on comment (target_type, target_id, created_at);
create index comment_target_user_idx on comment (target_user_id, created_at);
create index comment_user_idx on comment (user_id);

-- When the owner last looked at what their friends said on this hike. The owner's alone, and never sent.
alter table hike add column activity_seen_at timestamptz;

-- A reported comment's text as it was when reported, so that an admin sees it whatever its author does next. Null for
-- anything else, once the report is closed, and once the reporter or the author has deleted their account.
alter table content_report add column reported_text text;
