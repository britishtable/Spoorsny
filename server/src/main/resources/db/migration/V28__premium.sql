-- Premium: who has it and why. Nothing here is read while kaapspoor.premium.mode is OFF, the default.
alter table app_user
    add column founding_tester boolean not null default false,
    add column trial_used_at timestamptz,
    -- The free offline map and when it was chosen. Added now; the offline-region limit writes them.
    add column free_region_group text,
    add column free_region_chosen_at timestamptz,
    add column show_supporter_badge boolean not null default true;

-- One row per subscription a person holds, as its cashier last reported it.
create table subscription (
    id uuid primary key,
    user_id uuid not null references app_user (id),
    source text not null check (source in ('PLAY', 'WEB')),
    -- The cashier's own name for the subscription.
    reference text not null,
    plan text not null check (plan in ('MONTHLY', 'YEARLY', 'YEARLY_TESTER')),
    state text not null check (state in ('TRIAL', 'ACTIVE', 'CANCELLED', 'GRACE', 'ON_HOLD', 'EXPIRED', 'REVOKED')),
    period_end timestamptz not null,
    will_renew boolean not null,
    trial boolean not null default false,
    grace_ends_at timestamptz,
    -- A test purchase: counts only for an admin or a closed tester.
    sandbox boolean not null default false,
    -- Set while the account has a live subscription from each source.
    duplicate boolean not null default false,
    started_at timestamptz not null,
    updated_at timestamptz not null,
    checked_at timestamptz not null,
    unique (source, reference)
);
create index subscription_user_idx on subscription (user_id);
create index subscription_period_end_idx on subscription (period_end);

-- Premium given without payment.
create table premium_grant (
    id uuid primary key,
    user_id uuid not null references app_user (id),
    reason text not null check (reason in ('TESTER', 'SUPPORT', 'OWNER')),
    ends_at timestamptz,
    note text not null default '',
    granted_by uuid references app_user (id),
    created_at timestamptz not null,
    revoked_at timestamptz
);
create index premium_grant_user_idx on premium_grant (user_id);

-- Every report received from a cashier, so that a repeat is ignored.
create table billing_event (
    source text not null check (source in ('PLAY', 'WEB')),
    event_id text not null,
    type text not null,
    user_id uuid references app_user (id),
    received_at timestamptz not null,
    primary key (source, event_id)
);

create table tester_code (
    code text primary key,
    label text not null,
    max_uses int not null check (max_uses > 0),
    expires_at timestamptz not null,
    grant_ends_at timestamptz not null,
    created_by uuid references app_user (id),
    created_at timestamptz not null
);

create table tester_code_use (
    code text not null references tester_code (code),
    user_id uuid not null references app_user (id),
    used_at timestamptz not null,
    primary key (code, user_id)
);
