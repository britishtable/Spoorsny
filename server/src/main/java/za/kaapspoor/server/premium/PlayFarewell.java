package za.kaapspoor.server.premium;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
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
    static final String OWNER_STUCK_SUBJECT = "A deleted account is still not finished with at RevenueCat";
    static final String OWNER_DONE_SUBJECT = "A deleted account's Google Play subscription is cancelled";
    private static final String AGAIN = "\nThe server tries again once a day, and writes to you if it cancels one.\n";

    /** The note in {@code billing_event} that an account's leaving is not finished with. */
    static final String TYPE = "ACCOUNT_DELETED";
    /** That the owner has been told of an order that cannot be cancelled, and that a deletion is a week old. */
    private static final String TOLD = "ACCOUNT_DELETED_TOLD";
    private static final String STUCK = "ACCOUNT_DELETED_STUCK";
    private static final Duration A_WEEK = Duration.ofDays(7);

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

    private record Unfinished(UUID userId, Instant since) {}

    /**
     * Finishes what could not be done when the accounts were deleted. The hikers' addresses are gone by now, so it
     * is the owner who is told: of each order that cannot be cancelled, once, and once more after a week of trying.
     */
    public void retry() {
        for (Unfinished u : jdbc.query("select user_id, received_at from billing_event where source = 'PLAY' and type = ?"
                        + " order by received_at limit 100",
                (rs, i) -> new Unfinished(rs.getObject("user_id", UUID.class),
                        rs.getObject("received_at", OffsetDateTime.class).toInstant()), TYPE)) {
            String wrong;
            try {
                wrong = finish(u.userId);
            } catch (RuntimeException e) {
                log.warn("Could not finish with deleted account {} at RevenueCat; it will be tried again tomorrow",
                        u.userId, e);
                wrong = "RevenueCat could not be asked whether it has a Google Play subscription."
                        + " If it has, it is still being charged.";
            }
            String told = STUCK + ":" + u.userId;
            if (wrong != null && !clock.instant().isBefore(u.since.plus(A_WEEK)) && !events.seen(Source.PLAY, told)
                    && send(reportTo, OWNER_STUCK_SUBJECT, "Account " + u.userId + " was deleted over a week ago, and each"
                            + " day since the server has failed to finish with it at RevenueCat.\n" + wrong + "\n"
                            + "Look the account up in RevenueCat by the id above. The server goes on trying once a day,"
                            + " but will not write about this delay again.\n")) {
                events.firstSight(Source.PLAY, told, STUCK, u.userId);
            }
        }
    }

    /** @return what is still wrong, or null when it is done */
    private String finish(UUID userId) {
        List<String> stuck = new ArrayList<>();
        boolean any = cancel(userId, ask(userId), stuck);
        if (!stuck.isEmpty()) {
            stuck.forEach(transaction -> tellOwner(userId, transaction));
            return "Its Google Play subscription could not be cancelled and is still being charged. Order: "
                    + String.join(", ", stuck);
        }
        if (any) {
            send(reportTo, OWNER_DONE_SUBJECT, "The Google Play subscription of deleted account " + userId
                    + " has now been cancelled. There is nothing left to do.\n");
        }
        return forget(userId) ? null
                : "Nothing is being charged, but RevenueCat could not delete its record of the account.";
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
    private boolean forget(UUID userId) {
        try {
            revenueCat.forget(userId);
        } catch (RuntimeException e) {
            log.warn("RevenueCat could not delete customer {}, whose account is deleted; it will be tried again", userId, e);
            return false;
        }
        // Finished with: the note that it was not, and what the owner was told meanwhile.
        jdbc.update("delete from billing_event where source = 'PLAY' and user_id = ? and type in (?, ?, ?)",
                userId, TYPE, TOLD, STUCK);
        return true;
    }

    /** Tells the owner of an order that cannot be cancelled, unless they have been told of it. */
    private void tellOwner(UUID userId, String order) {
        // A renewal changes an order number's ending, and is no news.
        String told = TOLD + ":" + userId + ":" + RevenueCatCashier.reference(order);
        if (events.seen(Source.PLAY, told)) {
            return;
        }
        // The whole order number: it is what Play Console and RevenueCat are searched by.
        if (send(reportTo, OWNER_SUBJECT, "Account " + userId + " was deleted, and its Google Play subscription"
                + " could not be cancelled. It will go on being charged.\nOrder: " + order + "\n"
                + "Cancel it in Play Console (Order management) or in RevenueCat." + AGAIN)) {
            events.firstSight(Source.PLAY, told, TOLD, userId);
        }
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

    private boolean send(String to, String subject, String text) {
        try {
            mailer.send(to, subject, text);
            return true;
        } catch (RuntimeException e) {
            log.warn("Could not send \"{}\"", subject, e);
            return false;
        }
    }
}
