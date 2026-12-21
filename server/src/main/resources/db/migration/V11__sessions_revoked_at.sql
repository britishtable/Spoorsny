-- When every session of the user was last ended (a password reset, an account claimed by its email's
-- owner). An access token issued before it is refused at once rather than living out its 15 minutes.
alter table app_user add column sessions_revoked_at timestamptz;
