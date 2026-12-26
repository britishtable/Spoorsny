package za.kaapspoor.server.premium;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * When something next needs doing about a subscription, remembered here so that {@link PremiumRounds} can look
 * often without asking the database, which sleeps when it is left alone. The daily round fills it afresh; a
 * report from a cashier corrects it in between.
 */
@Component
class Upcoming {

    /** A renewal's report takes minutes, or hours. This long after its date we ask, and this long after each asking. */
    static final Duration ASK_EVERY = Duration.ofHours(1);

    private record Key(UUID userId, Source source) {}

    private final Map<Key, Instant> renewals = new ConcurrentHashMap<>();
    private final Map<UUID, Instant> reminders = new ConcurrentHashMap<>();

    void clear() {
        renewals.clear();
        reminders.clear();
    }

    void renewal(UUID userId, Source source, Instant ask) {
        renewals.merge(new Key(userId, source), ask, (a, b) -> a.isBefore(b) ? a : b);
    }

    void reminder(UUID userId, Instant send) {
        reminders.put(userId, send);
    }

    /** A cashier has just said this is all the account holds from it. */
    void heard(UUID userId, Source source, List<SubscriptionSnapshot> held, Instant now) {
        renewals.remove(new Key(userId, source));
        if (source == Source.PLAY) {
            reminders.remove(userId);
        }
        for (SubscriptionSnapshot s : held) {
            if (!s.willRenew() || s.state() != SubState.TRIAL && s.state() != SubState.ACTIVE) {
                continue;
            }
            if (!now.isAfter(s.periodEnd().plus(PremiumService.RENEWAL_ALLOWANCE))) {
                renewal(userId, source, (s.periodEnd().isAfter(now) ? s.periodEnd() : now).plus(ASK_EVERY));
            }
            Instant send = s.periodEnd().minus(TrialReminder.SEND_BEFORE);
            // One whose time has come already is sent by whoever asked the cashier.
            if (source == Source.PLAY && s.state() == SubState.TRIAL && send.isAfter(now)) {
                reminder(userId, send);
            }
        }
    }

    boolean renewalDue(Instant now) {
        return renewals.values().stream().anyMatch(t -> !t.isAfter(now));
    }

    boolean reminderDue(Instant now) {
        return reminders.values().stream().anyMatch(t -> !t.isAfter(now));
    }
}
