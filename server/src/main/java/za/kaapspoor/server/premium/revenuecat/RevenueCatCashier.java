package za.kaapspoor.server.premium.revenuecat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.premium.Cashier;
import za.kaapspoor.server.premium.CashierUnavailableException;
import za.kaapspoor.server.premium.Plan;
import za.kaapspoor.server.premium.Source;
import za.kaapspoor.server.premium.SubState;
import za.kaapspoor.server.premium.SubscriptionSnapshot;
import za.kaapspoor.server.premium.revenuecat.RevenueCat.Subscription;

/** Google Play's till: turns what RevenueCat says about an account into our own states. */
@Component
@ConditionalOnProperty("kaapspoor.premium.revenuecat.api-key")
public class RevenueCatCashier implements Cashier {

    /** The one subscription in Google Play. Its base plans are {@code monthly}, {@code yearly} and {@code yearly-tester}. */
    static final String PRODUCT = "premium";

    /** Google holds an unpaid subscription for at most this long, its grace period included. */
    static final Duration LONGEST_HOLD = Duration.ofDays(60);
    /** Google can take hours to report a renewal; this long after its date a silent one has ended. */
    static final Duration RENEWAL_LATE = Duration.ofDays(3);
    /** Google cancels what it cannot charge, so a cancellation this close to the failed payment is not the hiker's. */
    private static final Duration SAME_MOMENT = Duration.ofMinutes(1);

    private static final Logger log = LoggerFactory.getLogger(RevenueCatCashier.class);

    private final RevenueCat revenueCat;
    private final RevenueCatProperties properties;
    private final Clock clock;

    RevenueCatCashier(RevenueCat revenueCat, RevenueCatProperties properties, Clock clock) {
        this.revenueCat = revenueCat;
        this.properties = properties;
        this.clock = clock;
    }

    @Override
    public Source source() {
        return Source.PLAY;
    }

    @Override
    public boolean configured() {
        return properties.configured();
    }

    @Override
    public List<SubscriptionSnapshot> fetch(UUID userId) {
        Instant now = clock.instant();
        List<SubscriptionSnapshot> found = new ArrayList<>();
        for (Map.Entry<String, Subscription> e : revenueCat.subscriptions(userId).entrySet()) {
            Subscription s = e.getValue();
            // The product alone, or with its plan: RevenueCat's own pages show both.
            String[] id = e.getKey().split(":", 2);
            if (!"play_store".equals(s.store()) || !PRODUCT.equals(id[0])) {
                log.warn("RevenueCat reports a subscription to {} from {}, which is not ours", id[0], s.store());
                continue;
            }
            found.add(snapshot(s, id.length == 2 ? id[1] : s.productPlanIdentifier(), now));
        }
        return found;
    }

    private static SubscriptionSnapshot snapshot(Subscription s, String plan, Instant now) {
        if (s.expiresDate() == null || s.storeTransactionId() == null || s.storeTransactionId().isBlank()) {
            throw new CashierUnavailableException("RevenueCat reports a subscription with no end or no order number");
        }
        boolean trial = "trial".equals(s.periodType());
        SubState state = state(s, trial, now);
        boolean willRenew = renews(state);
        return new SubscriptionSnapshot(reference(s.storeTransactionId()), plan(plan), state, s.expiresDate(), willRenew,
                trial, state == SubState.GRACE ? s.gracePeriodExpiresDate() : null, s.isSandbox(),
                s.originalPurchaseDate());
    }

    private static boolean renews(SubState state) {
        return switch (state) {
            case TRIAL, ACTIVE, GRACE, ON_HOLD -> true;
            case CANCELLED, EXPIRED, REVOKED -> false;
        };
    }

    /** Whether Google Play would go on charging for it. Any plan of any product: this asks what costs money, not what we sell. */
    public static boolean wouldChargeAgain(Subscription s, Instant now) {
        return "play_store".equals(s.store())
                && (s.expiresDate() == null || renews(state(s, "trial".equals(s.periodType()), now)));
    }

    static SubState state(Subscription s, boolean trial, Instant now) {
        if (s.refundedAt() != null) {
            return SubState.REVOKED;
        }
        if (s.gracePeriodExpiresDate() != null && now.isBefore(s.gracePeriodExpiresDate())) {
            return SubState.GRACE;
        }
        boolean unpaid = s.billingIssuesDetectedAt() != null;
        boolean cancelled = s.unsubscribeDetectedAt() != null && !(unpaid
                && Duration.between(s.billingIssuesDetectedAt(), s.unsubscribeDetectedAt()).abs()
                        .compareTo(SAME_MOMENT) <= 0);
        if (!now.isAfter(s.expiresDate())) {
            return cancelled ? SubState.CANCELLED : trial ? SubState.TRIAL : SubState.ACTIVE;
        }
        Duration past = Duration.between(s.expiresDate(), now);
        if (!cancelled && unpaid && past.compareTo(LONGEST_HOLD) <= 0) {
            return SubState.ON_HOLD;
        }
        if (s.autoResumeDate() != null && now.isBefore(s.autoResumeDate())) {
            return SubState.ON_HOLD;
        }
        if (!cancelled && !unpaid && past.compareTo(RENEWAL_LATE) <= 0) {
            return SubState.ACTIVE;
        }
        return SubState.EXPIRED;
    }

    private static Plan plan(String basePlan) {
        return switch (basePlan == null ? "" : basePlan) {
            case "monthly" -> Plan.MONTHLY;
            case "yearly" -> Plan.YEARLY;
            case "yearly-tester" -> Plan.YEARLY_TESTER;
            default -> throw new CashierUnavailableException("RevenueCat reports a plan we do not sell: " + basePlan);
        };
    }

    /** Google numbers an order's renewals {@code GPA.1234..0}, {@code ..1}; the order itself is the subscription. */
    public static String reference(String transaction) {
        int renewal = transaction.indexOf("..");
        return renewal > 0 ? transaction.substring(0, renewal) : transaction;
    }
}
