-- A link emailed after registering with a password, to prove the address belongs to whoever
-- registered it. Only the hash of its token is kept. Existing accounts keep email_verified as it
-- is: true where Google or Apple proved the address or a password reset was completed, false
-- otherwise (those are asked to verify when they next open the app).
create table email_verification (
    id         uuid primary key,
    user_id    uuid not null references app_user (id),
    token_hash bytea not null unique,
    expires_at timestamptz not null,
    created_at timestamptz not null
);
create index email_verification_user_id_idx on email_verification (user_id);
