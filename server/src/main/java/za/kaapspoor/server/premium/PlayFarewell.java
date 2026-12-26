package za.kaapspoor.server.premium;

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

    private static final Logger log = LoggerFactory.getLogger(PlayFarewell.class);

    private final JdbcTemplate jdbc;
    private final RevenueCat revenueCat;
    private final RevenueCatProperties properties;
    private final Mailer mailer;
    private final String reportTo;

    PlayFarewell(JdbcTemplate jdbc, RevenueCat revenueCat, RevenueCatProperties properties, Mailer mailer,
            @Value("${kaapspoor.moderation.report-to}") String reportTo) {
        this.jdbc = jdbc;
        this.revenueCat = revenueCat;
        this.properties = properties;
        this.mailer = mailer;
        this.reportTo = reportTo;
    }

    /** Called inside the deletion, before anything is removed. Everything it does waits until that is committed. */
    public void leaving(UUID userId) {
        // Those that would charge again. One already cancelled runs out by itself.
        List<String> renewing = jdbc.queryForList("select reference from subscription where user_id = ? and source = 'PLAY'"
                + " and will_renew and state in ('TRIAL', 'ACTIVE', 'GRACE', 'ON_HOLD')", String.class, userId);
        if (renewing.isEmpty() && !properties.configured()) {
            return;
        }
        Map<String, Object> user = jdbc.queryForMap(
                "select u.email, " + Verification.sql("u") + " as verified from app_user u where u.id = ?", userId);
        String email = Boolean.TRUE.equals(user.get("verified")) ? (String) user.get("email") : null;
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                left(userId, renewing, email);
            }
        });
    }

    private void left(UUID userId, List<String> renewing, String email) {
        boolean cancelled = true;
        for (String reference : renewing) {
            try {
                if (!properties.configured()) {
                    throw new CashierUnavailableException("RevenueCat's keys are not set");
                }
                revenueCat.cancel(userId, reference);
            } catch (RuntimeException e) {
                cancelled = false;
                log.warn("Could not cancel the Google Play subscription ending {} of deleted account {}",
                        SubscriptionSync.tail(reference), userId, e);
                // The whole reference: it is what Play Console and RevenueCat are searched by.
                send(reportTo, OWNER_SUBJECT, "Account " + userId + " was deleted, and its Google Play subscription"
                        + " could not be cancelled. It will go on being charged.\nOrder: " + reference + "\n"
                        + "Cancel it in Play Console (Order management) or in RevenueCat.\n");
            }
        }
        // While something is still charging, RevenueCat's record is how the owner finds it.
        if (cancelled && properties.configured()) {
            try {
                revenueCat.forget(userId);
            } catch (RuntimeException e) {
                log.warn("RevenueCat could not delete customer {}, whose account is deleted", userId, e);
            }
        }
        if (!renewing.isEmpty() && email != null) {
            send(email, SUBJECT, "Your Spoorsny account has been deleted, as you asked.\n\n" + (cancelled
                    ? "Your Premium subscription was billed by Google Play. We've asked Google Play to cancel it, so you"
                            + " won't be charged again. You can check here:\n"
                    : "Your Premium subscription is billed by Google Play, and deleting your account did not cancel it."
                            + " To stop being charged, cancel it here:\n")
                    + GooglePlay.MANAGE + "\n");
        }
    }

    private void send(String to, String subject, String text) {
        try {
            mailer.send(to, subject, text);
        } catch (RuntimeException e) {
            log.warn("Could not send \"{}\"", subject, e);
        }
    }
}
