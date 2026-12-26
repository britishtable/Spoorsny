package za.kaapspoor.server.premium;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Everything about subscriptions that happens by the clock. The database is on a plan with a limit on the hours
 * it is awake, so it is asked once a day, and otherwise only when {@link Upcoming} says there is something to do:
 * a renewal nobody has reported, at most once an hour; a free week about to end, at most every six hours.
 */
@Component
public class PremiumRounds {

    static final Duration DAILY = Duration.ofHours(24);
    static final Duration REMIND_EVERY = Duration.ofHours(6);

    private static final Logger log = LoggerFactory.getLogger(PremiumRounds.class);

    private final PremiumService premium;
    private final SubscriptionCheck check;
    private final TrialReminder reminder;
    private final PlayFarewell farewell;
    private final Upcoming upcoming;
    private final Clock clock;

    private Instant nextDaily = Instant.MIN;
    private Instant lastRound = Instant.MIN;

    PremiumRounds(PremiumService premium, SubscriptionCheck check, TrialReminder reminder, PlayFarewell farewell,
            Upcoming upcoming, Clock clock) {
        this.premium = premium;
        this.check = check;
        this.reminder = reminder;
        this.farewell = farewell;
        this.upcoming = upcoming;
        this.clock = clock;
    }

    /** As after a restart: the next look is a daily round. */
    synchronized void startAfresh() {
        nextDaily = Instant.MIN;
        lastRound = Instant.MIN;
        upcoming.clear();
    }

    /** @return whether there was anything to do; when not, the database was not asked */
    @Scheduled(initialDelay = 15 * 60 * 1000L, fixedDelay = 10 * 60 * 1000L)
    public synchronized boolean look() {
        Instant now = clock.instant();
        boolean daily = !now.isBefore(nextDaily);
        if (!daily && !(upcoming.renewalDue(now) && since(lastRound, now, Upcoming.ASK_EVERY))
                && !(upcoming.reminderDue(now) && since(lastRound, now, REMIND_EVERY))) {
            return false;
        }
        lastRound = now;
        if (daily) {
            nextDaily = now.plus(DAILY);
            attempt("finishing with deleted accounts", farewell::retry);
        }
        if (premium.mode() != PremiumMode.OFF) {
            attempt("the subscription check", check::runOnce);
            attempt("the free week reminders", reminder::runOnce);
            attempt("looking ahead", () -> {
                upcoming.clear();
                Instant until = nextDaily.plus(Duration.ofHours(1));
                check.lookAhead(until);
                reminder.lookAhead(until);
            });
        }
        return true;
    }

    private static boolean since(Instant last, Instant now, Duration wait) {
        return last.equals(Instant.MIN) || !now.isBefore(last.plus(wait));
    }

    private void attempt(String what, Runnable work) {
        try {
            work.run();
        } catch (RuntimeException e) {
            log.warn("The premium round failed at {}; it will be tried again at the next daily round", what, e);
        }
    }
}
