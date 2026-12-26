package za.kaapspoor.server.premium;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.mail.Mailer;

/**
 * Tells a hiker, two days before a free week through Google Play ends, that they are about to be charged and
 * how to stop it. Once for each free week. It names no amount: only Google knows what it will charge them.
 */
@Component
public class TrialReminder {

    /**
     * Two days is what the hiker was promised, so it is never less. {@link PremiumRounds} sends them at most every
     * six hours, so one can be up to seven hours early.
     */
    static final Duration SEND_BEFORE = Duration.ofDays(2).plus(PremiumRounds.REMIND_EVERY).plusHours(1);
    static final String TYPE = "TRIAL_REMINDER";

    private static final DateTimeFormatter DAY =
            DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.ENGLISH).withZone(ZoneId.of("Africa/Johannesburg"));

    private static final Logger log = LoggerFactory.getLogger(TrialReminder.class);

    private final JdbcTemplate jdbc;
    private final PremiumService premium;
    private final BillingEvents events;
    private final Upcoming upcoming;
    private final Mailer mailer;
    private final Clock clock;

    TrialReminder(JdbcTemplate jdbc, PremiumService premium, BillingEvents events, Upcoming upcoming,
            Mailer mailer, Clock clock) {
        this.jdbc = jdbc;
        this.premium = premium;
        this.events = events;
        this.upcoming = upcoming;
        this.mailer = mailer;
        this.clock = clock;
    }

    private record Due(UUID id, UUID userId, String email, Plan plan, Instant end) {}

    /** @return how many hikers were reminded */
    public int runOnce() {
        return send(null);
    }

    /** The same for one account, straight after its subscription was read. A test purchase's free week lasts minutes. */
    public void remind(UUID userId) {
        try {
            send(userId);
        } catch (RuntimeException e) {
            log.warn("Could not look at account {} for a free week reminder; the next round will", userId, e);
        }
    }

    /** Notes the reminders that will be due before then. */
    void lookAhead(Instant until) {
        due(null, until.plus(SEND_BEFORE)).forEach(d -> upcoming.reminder(d.userId, d.end.minus(SEND_BEFORE)));
    }

    private int send(UUID only) {
        if (premium.mode() == PremiumMode.OFF) {
            return 0;
        }
        int sent = 0;
        for (Due d : due(only, clock.instant().plus(SEND_BEFORE))) {
            if (remind(d)) {
                sent++;
            }
        }
        return sent;
    }

    /** The free weeks ending by then, still ahead, whose hiker can be written to and has not been. */
    private List<Due> due(UUID only, Instant by) {
        return jdbc.query("select s.id, s.user_id, u.email, s.plan, s.period_end from subscription s"
                        + " join app_user u on u.id = s.user_id"
                        + " where s.source = 'PLAY' and s.state = 'TRIAL' and s.will_renew"
                        + " and s.period_end > ? and s.period_end <= ?"
                        + " and u.deleted_at is null and u.email is not null and " + Verification.sql("u")
                        + " and not exists (select 1 from billing_event b where b.source = 'PLAY'"
                        + " and b.event_id = ? || s.id::text)"
                        + " and (?::uuid is null or u.id = ?::uuid) order by s.period_end",
                (rs, i) -> new Due(rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class),
                        rs.getString("email"), Plan.valueOf(rs.getString("plan")),
                        rs.getObject("period_end", OffsetDateTime.class).toInstant()),
                clock.instant().atOffset(ZoneOffset.UTC), by.atOffset(ZoneOffset.UTC), TYPE + ":", only, only)
                // A test purchase that does not count is nobody's free week.
                .stream().filter(d -> premium.liveSubscriptions(d.userId).stream().anyMatch(l -> l.id().equals(d.id)))
                .toList();
    }

    private boolean remind(Due d) {
        String event = TYPE + ":" + d.id;
        if (!events.firstSight(Source.PLAY, event, TYPE, d.userId)) {
            return false;
        }
        String day = DAY.format(d.end);
        try {
            mailer.send(d.email, "Your free week of Premium ends on " + day, "Your free week of Spoorsny Premium ends on "
                    + day + ". Google Play will then charge you the price you were shown when you started, and again each "
                    + (d.plan == Plan.MONTHLY ? "month" : "year") + " until you cancel.\n\n"
                    + "To stop before you are charged, cancel in Google Play:\n" + GooglePlay.MANAGE + "\n\n"
                    + "If you cancel, you keep Premium until " + day + ". If you want to carry on, there is nothing to do.\n");
            return true;
        } catch (RuntimeException e) {
            events.forget(Source.PLAY, event);
            log.warn("Could not send account {} its free week reminder; it will be tried again", d.userId, e);
            return false;
        }
    }
}
