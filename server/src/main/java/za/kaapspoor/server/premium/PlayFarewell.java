package za.kaapspoor.server.premium;

import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.mail.Mailer;
import za.kaapspoor.server.premium.revenuecat.RevenueCat;
import za.kaapspoor.server.premium.revenuecat.RevenueCat.Subscription;
import za.kaapspoor.server.premium.revenuecat.RevenueCatCashier;
import za.kaapspoor.server.premium.revenuecat.RevenueCatProperties;

/**
 * What happens at Google Play and RevenueCat when an account is deleted. Google goes on charging for a
 * subscription whose account is gone, so it is cancelled; and RevenueCat is asked to delete what it holds,
 * which also lets the same Google account's subscription be taken up by a new Spoorsny account.
 */
@Component
public class PlayFarewell {

    static final String SUBJECT = "Your Spoorsny account is deleted";
    static final String OWNER_SUBJECT = "Cancel a Google Play subscription by hand";
    static final String OWNER_UNKNOWN_SUBJECT = "A deleted account may still have a Google Play subscription";
    static final String OWNER_DONE_SUBJECT = "A deleted account's Google Play subscription is cancelled";
    private static final String AGAIN = "\nThe server tries again once a day, and writes to you if it cancels one.\n";

    /** The note in {@code billing_event} that an account's leaving is not finished with. */
    static final String TYPE = "ACCOUNT_DELETED";

    private static final Logger log = LoggerFactory.getLogger(PlayFarewell.class);

    private final JdbcTemplate jdbc;
    private final RevenueCat revenueCat;
    private final RevenueCatProperties properties;
    private final BillingEvents events;
    private final Mailer mailer;
    private final Clock clock;
    private final String reportTo;

    PlayFarewell(JdbcTemplate jdbc, RevenueCat revenueCat, RevenueCatProperties properties,
            BillingEvents events, Mailer mailer, Clock clock,
            @Value("${kaapspoor.moderation.report-to}") String reportTo) {
        this.jdbc = jdbc;
        this.revenueCat = revenueCat;
        this.properties = properties;
        this.events = events;
        this.mailer = mailer;
        this.clock = clock;
        this.reportTo = reportTo;
    }

    /**
     * Called inside the deletion, before anything is removed. What it has to do waits until that is committed, and
     * is written down with it, so that a server stopped in between, or RevenueCat not answering, only delays it.
     */
    public void leaving(UUID userId) {
        // Those we know would charge again. RevenueCat may know of others: the report of one can fail to reach us.
        List<String> known = jdbc.queryForList("select reference from subscription where user_id = ? and source = 'PLAY'"
                + " and will_renew and state in ('TRIAL', 'ACTIVE', 'GRACE', 'ON_HOLD')", String.class, userId);
        if (known.isEmpty() && !properties.configured()) {
            return;
        }
        Map<String, Object> user = jdbc.queryForMap(
                "select u.email, " + Verification.sql("u") + " as verified from app_user u where u.id = ?", userId);
        String email = Boolean.TRUE.equals(user.get("verified")) ? (String) user.get("email") : null;
        events.firstSight(Source.PLAY, TYPE + ":" + userId, TYPE, userId);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                left(userId, known, email);
            }
        });
    }

    private void left(UUID userId, List<String> known, String email) {
        Map<String, Subscription> held;
        try {
            held = ask(userId);
        } catch (RuntimeException e) {
            log.warn("Could not ask RevenueCat what deleted account {} holds", userId, e);
            if (known.isEmpty()) {
                send(reportTo, OWNER_UNKNOWN_SUBJECT, "Account " + userId + " was deleted, and RevenueCat could not be"
                        + " asked whether it has a Google Play subscription. We know of none." + AGAIN);
            } else {
                known.forEach(reference -> tellOwner(userId, reference));
                tellHiker(email, false);
            }
            return;
        }
        List<String> stuck = new ArrayList<>();
        boolean any = cancel(userId, held, stuck);
        stuck.forEach(transaction -> tellOwner(userId, transaction));
        if (any) {
            tellHiker(email, stuck.isEmpty());
        }
        if (stuck.isEmpty()) {
            forget(userId);
        }
    }

    /** Finishes what could not be done when the accounts were deleted. The hikers' addresses are gone by now. */
    public void retry() {
        if (!properties.configured()) {
            return;
        }
        for (UUID userId : jdbc.queryForList("select user_id from billing_event where source = 'PLAY' and type = ?"
                + " order by received_at limit 100", UUID.class, TYPE)) {
            try {
                List<String> stuck = new ArrayList<>();
                boolean any = cancel(userId, ask(userId), stuck);
                if (!stuck.isEmpty()) {
                    continue; // the owner was told the first time
                }
                if (any) {
                    send(reportTo, OWNER_DONE_SUBJECT, "The Google Play subscription of deleted account " + userId
                            + " has now been cancelled. There is nothing left to do.\n");
                }
                forget(userId);
            } catch (RuntimeException e) {
                log.warn("Could not finish with deleted account {} at RevenueCat; it will be tried again tomorrow", userId, e);
            }
        }
    }

    @Scheduled(initialDelay = 15 * 60 * 1000L, fixedDelay = 24 * 60 * 60 * 1000L)
    void scheduledRetry() {
        try {
            retry();
        } catch (RuntimeException e) {
            log.warn("Finishing with deleted accounts at RevenueCat failed; it will run again tomorrow", e);
        }
    }

    private Map<String, Subscription> ask(UUID userId) {
        if (!properties.configured()) {
            throw new CashierUnavailableException("RevenueCat's keys are not set");
        }
        return revenueCat.subscriptions(userId);
    }

    /**
     * Cancels each one that would charge again, by the order number RevenueCat itself gives for it.
     *
     * @param stuck takes the order numbers of those that could not be cancelled
     * @return whether there were any
     */
    private boolean cancel(UUID userId, Map<String, Subscription> held, List<String> stuck) {
        boolean any = false;
        for (Subscription s : held.values()) {
            if (!RevenueCatCashier.wouldChargeAgain(s, clock.instant())) {
                continue;
            }
            any = true;
            String transaction = s.storeTransactionId();
            try {
                if (transaction == null || transaction.isBlank()) {
                    throw new CashierUnavailableException("RevenueCat gives no order number");
                }
                revenueCat.cancel(userId, transaction);
            } catch (RuntimeException e) {
                stuck.add(transaction == null ? "not given" : transaction);
                log.warn("Could not cancel a Google Play subscription of deleted account {}", userId, e);
            }
        }
        return any;
    }

    /** Only once nothing is charging: until then RevenueCat's record is how the owner finds it. */
    private void forget(UUID userId) {
        try {
            revenueCat.forget(userId);
        } catch (RuntimeException e) {
            log.warn("RevenueCat could not delete customer {}, whose account is deleted; it will be tried again", userId, e);
            return;
        }
        events.forget(Source.PLAY, TYPE + ":" + userId);
    }

    private void tellOwner(UUID userId, String order) {
        // The whole order number: it is what Play Console and RevenueCat are searched by.
        send(reportTo, OWNER_SUBJECT, "Account " + userId + " was deleted, and its Google Play subscription"
                + " could not be cancelled. It will go on being charged.\nOrder: " + order + "\n"
                + "Cancel it in Play Console (Order management) or in RevenueCat." + AGAIN);
    }

    private void tellHiker(String email, boolean cancelled) {
        if (email == null) {
            return;
        }
        send(email, SUBJECT, "Your Spoorsny account has been deleted, as you asked.\n\n" + (cancelled
                ? "Your Premium subscription was billed by Google Play. We've asked Google Play to cancel it, so you"
                        + " won't be charged again. You can check here:\n"
                : "Your Premium subscription is billed by Google Play, and deleting your account did not cancel it."
                        + " To stop being charged, cancel it here:\n")
                + GooglePlay.MANAGE + "\n");
    }

    private void send(String to, String subject, String text) {
        try {
            mailer.send(to, subject, text);
        } catch (RuntimeException e) {
            log.warn("Could not send \"{}\"", subject, e);
        }
    }
}
