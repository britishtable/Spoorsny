package za.kaapspoor.server.premium.revenuecat;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.premium.CashierUnavailableException;
import za.kaapspoor.server.premium.Plan;
import za.kaapspoor.server.premium.SubState;
import za.kaapspoor.server.premium.SubscriptionSnapshot;
import za.kaapspoor.server.premium.revenuecat.RevenueCat.Subscription;

class RevenueCatCashierTest {

    private static final UUID USER = UUID.randomUUID();

    private final MutableClock clock = new MutableClock();
    private final FakeRevenueCat revenueCat = new FakeRevenueCat();
    private RevenueCatCashier cashier;
    private Instant now;

    @BeforeEach
    void setUp() {
        clock.reset();
        now = clock.instant();
        cashier = new RevenueCatCashier(revenueCat, new RevenueCatProperties("k", "s", "x"), clock);
    }

    private Subscription sub(Duration left, String period, Instant grace, Instant unpaid, Instant cancelled,
            Instant refunded, Instant resumes) {
        return new Subscription(now.plus(left), grace, unpaid, cancelled, refunded, resumes, now.minus(Duration.ofDays(40)),
                period, "yearly", "play_store", "GPA.1-2-3-4..2", false);
    }

    private SubscriptionSnapshot read(Subscription s) {
        revenueCat.held.put(USER, Map.of("premium", s));
        List<SubscriptionSnapshot> found = cashier.fetch(USER);
        assertThat(found).hasSize(1);
        return found.get(0);
    }

    private static final Duration AHEAD = Duration.ofDays(5);
    private static final Duration PAST = Duration.ofDays(-1);

    @Test
    void aFreeWeek() {
        SubscriptionSnapshot s = read(sub(AHEAD, "trial", null, null, null, null, null));
        assertThat(s.state()).isEqualTo(SubState.TRIAL);
        assertThat(s.trial()).isTrue();
        assertThat(s.willRenew()).isTrue();
        assertThat(s.periodEnd()).isEqualTo(now.plus(AHEAD));
    }

    @Test
    void aFreeWeekCancelledIsStillAFreeWeekToItsEnd() {
        SubscriptionSnapshot s = read(sub(AHEAD, "trial", null, null, now.minusSeconds(60), null, null));
        assertThat(s.state()).isEqualTo(SubState.CANCELLED);
        assertThat(s.trial()).isTrue();
        assertThat(s.willRenew()).isFalse();
    }

    @Test
    void paidAndRenewing() {
        SubscriptionSnapshot s = read(sub(AHEAD, "normal", null, null, null, null, null));
        assertThat(s.state()).isEqualTo(SubState.ACTIVE);
        assertThat(s.trial()).isFalse();
        assertThat(s.graceEndsAt()).isNull();
        assertThat(s.startedAt()).isEqualTo(now.minus(Duration.ofDays(40)));
    }

    @Test
    void cancelledRunsToItsDateThenEnds() {
        assertThat(read(sub(AHEAD, "normal", null, null, now.minusSeconds(60), null, null)).state())
                .isEqualTo(SubState.CANCELLED);
        assertThat(read(sub(PAST, "normal", null, null, now.minus(Duration.ofDays(9)), null, null)).state())
                .isEqualTo(SubState.EXPIRED);
    }

    @Test
    void aFailedPaymentInItsGracePeriod() {
        Instant grace = now.plus(Duration.ofDays(2));
        SubscriptionSnapshot s = read(sub(PAST, "normal", grace, now.plus(PAST), null, null, null));
        assertThat(s.state()).isEqualTo(SubState.GRACE);
        assertThat(s.graceEndsAt()).isEqualTo(grace);
        assertThat(s.willRenew()).isTrue();
        // RevenueCat reports Google's own cancelling with the failed payment: it is still being retried.
        assertThat(read(sub(PAST, "normal", grace, now.plus(PAST), now.plus(PAST), null, null)).state())
                .isEqualTo(SubState.GRACE);
    }

    @Test
    void aFailedPaymentPastItsGracePeriodIsOnHoldForSixtyDays() {
        Instant grace = now.minusSeconds(1);
        assertThat(read(sub(PAST, "normal", grace, now.plus(PAST), null, null, null)).state()).isEqualTo(SubState.ON_HOLD);
        assertThat(read(sub(PAST, "normal", null, now.plus(PAST), now.plus(PAST).plusSeconds(20), null, null)).state())
                .isEqualTo(SubState.ON_HOLD);
        assertThat(read(sub(Duration.ofDays(-60), "normal", null, now.minus(Duration.ofDays(60)), null, null, null)).state())
                .isEqualTo(SubState.ON_HOLD);
        assertThat(read(sub(Duration.ofDays(-61), "normal", null, now.minus(Duration.ofDays(61)), null, null, null)).state())
                .isEqualTo(SubState.EXPIRED);
    }

    @Test
    void cancelledByTheHikerWhileOnHoldHasEnded() {
        assertThat(read(sub(PAST, "normal", null, now.plus(PAST), now.minusSeconds(600), null, null)).state())
                .isEqualTo(SubState.EXPIRED);
    }

    @Test
    void refundedEndsAtOnceWhateverElseItSays() {
        SubscriptionSnapshot s = read(sub(AHEAD, "normal", now.plus(AHEAD), null, null, now.minusSeconds(5), null));
        assertThat(s.state()).isEqualTo(SubState.REVOKED);
        assertThat(s.willRenew()).isFalse();
    }

    @Test
    void aRenewalGoogleHasNotReportedYetIsNotAnEnd() {
        assertThat(read(sub(Duration.ofHours(-6), "normal", null, null, null, null, null)).state())
                .isEqualTo(SubState.ACTIVE);
        assertThat(read(sub(Duration.ofDays(-4), "normal", null, null, null, null, null)).state())
                .isEqualTo(SubState.EXPIRED);
    }

    @Test
    void pausedIsOnHold() {
        assertThat(read(sub(PAST, "normal", null, null, now.minus(Duration.ofDays(3)), null, now.plus(AHEAD))).state())
                .isEqualTo(SubState.ON_HOLD);
    }

    @Test
    void anOrderAndItsRenewalsAreOneSubscription() {
        assertThat(read(sub(AHEAD, "normal", null, null, null, null, null)).reference()).isEqualTo("GPA.1-2-3-4");
        assertThat(RevenueCatCashier.reference("GPA.1-2-3-4")).isEqualTo("GPA.1-2-3-4");
    }

    private Subscription from(String store, String plan) {
        return new Subscription(now.plus(AHEAD), null, null, null, null, null, now, "normal", plan, store, "GPA.1", true);
    }

    @Test
    void readsEachPlanWithOrWithoutItInTheName() {
        for (var e : Map.of("monthly", Plan.MONTHLY, "yearly", Plan.YEARLY, "yearly-tester", Plan.YEARLY_TESTER).entrySet()) {
            assertThat(read(from("play_store", e.getKey())).plan()).isEqualTo(e.getValue());
            revenueCat.held.put(USER, Map.of("premium:" + e.getKey(), from("play_store", null)));
            assertThat(cashier.fetch(USER)).singleElement().satisfies(s -> {
                assertThat(s.plan()).isEqualTo(e.getValue());
                assertThat(s.sandbox()).isTrue();
            });
        }
    }

    @Test
    void otherStoresAndProductsAreNotOurs() {
        revenueCat.held.put(USER, Map.of("rc_promo_premium_monthly", from("promotional", null),
                "something", from("play_store", "monthly"), "premium", from("app_store", "monthly")));
        assertThat(cashier.fetch(USER)).isEmpty();
    }

    @Test
    void whatItCannotReadChangesNothing() {
        revenueCat.held.put(USER, Map.of("premium", from("play_store", "weekly")));
        assertThatThrownBy(() -> cashier.fetch(USER)).isInstanceOf(CashierUnavailableException.class);
        revenueCat.held.put(USER, Map.of("premium", new Subscription(null, null, null, null, null, null, now, "normal",
                "yearly", "play_store", "GPA.1", false)));
        assertThatThrownBy(() -> cashier.fetch(USER)).isInstanceOf(CashierUnavailableException.class);
    }
}
