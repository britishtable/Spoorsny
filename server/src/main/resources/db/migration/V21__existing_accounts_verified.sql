-- The owner's decision at the security release: every account that exists when it deploys counts as
-- verified (the closed test's own accounts); every account made from then on verifies by an emailed link.
-- Deleted accounts keep no address, so there is nothing to vouch for.
update app_user set email_verified = true
where deleted_at is null and email is not null and not email_verified;
