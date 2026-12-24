package za.kaapspoor.server.premium;

import java.time.Instant;

/**
 * One subscription as its cashier describes it now.
 *
 * @param reference the cashier's own name for the subscription; with the source it identifies the row
 * @param graceEndsAt set while a failed renewal is being retried, else null
 * @param sandbox a test purchase
 */
public record SubscriptionSnapshot(
        String reference, Plan plan, SubState state, Instant periodEnd, boolean willRenew,
        boolean trial, Instant graceEndsAt, boolean sandbox, Instant startedAt) {}
