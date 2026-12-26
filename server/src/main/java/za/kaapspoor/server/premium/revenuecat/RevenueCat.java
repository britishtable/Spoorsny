package za.kaapspoor.server.premium.revenuecat;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import za.kaapspoor.server.premium.CashierUnavailableException;

/**
 * What the server asks of RevenueCat. An account is known there by its id and nothing else.
 * Every call throws {@link CashierUnavailableException} when it did not work.
 */
public interface RevenueCat {

    /**
     * The customer's subscriptions, by product. Asking about someone RevenueCat has never heard of creates
     * them there, so this is only for accounts that exist.
     */
    Map<String, Subscription> subscriptions(UUID userId);

    /** Stops a Google Play subscription renewing. What is paid for runs to its end. */
    void cancel(UUID userId, String transaction);

    /** Has RevenueCat delete the customer. One it does not know is already gone. */
    void forget(UUID userId);

    /** One entry of {@code subscriber.subscriptions}, as far as we read it. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    record Subscription(
            Instant expiresDate,
            Instant gracePeriodExpiresDate,
            Instant billingIssuesDetectedAt,
            Instant unsubscribeDetectedAt,
            Instant refundedAt,
            Instant autoResumeDate,
            Instant originalPurchaseDate,
            String periodType,
            String productPlanIdentifier,
            String store,
            String storeTransactionId,
            boolean isSandbox) {}
}
