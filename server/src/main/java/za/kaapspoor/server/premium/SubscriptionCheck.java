package za.kaapspoor.server.premium;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Once a day, asks the cashier again about any subscription that should have renewed or ended over a day
 * ago and still reads as live: the report of what happened to it may never have reached us.
 */
@Component
public class SubscriptionCheck {

    static final Duration PAST_END = Duration.ofHours(24);
    static final Duration NOT_ASKED_FOR = Duration.ofHours(20);
    static final int MAX_A_RUN = 500;

    private static final Logger log = LoggerFactory.getLogger(SubscriptionCheck.class);

    private final JdbcTemplate jdbc;
    private final SubscriptionSync sync;
    private final PremiumService premium;
    private final Clock clock;

    SubscriptionCheck(JdbcTemplate jdbc, SubscriptionSync sync, PremiumService premium, Clock clock) {
        this.jdbc = jdbc;
        this.sync = sync;
        this.premium = premium;
        this.clock = clock;
    }

    @Scheduled(initialDelay = 15 * 60 * 1000L, fixedDelay = 24 * 60 * 60 * 1000L)
    void scheduledCheck() {
        try {
            runOnce();
        } catch (RuntimeException e) {
            log.warn("The daily subscription check failed; it will run again tomorrow", e);
        }
    }

    private record Due(UUID userId, Source source) {}

    /** @return how many accounts' subscriptions were asked about and written */
    public int runOnce() {
        if (premium.mode() == PremiumMode.OFF) {
            return 0;
        }
        // With no cashier to ask, a source's rows and their checked_at stay as they are.
        List<String> askable = Arrays.stream(Source.values()).filter(sync::canAsk).map(Source::name).toList();
        if (askable.isEmpty()) {
            return 0;
        }
        Instant now = clock.instant();
        // A deleted account's rows are a record and no more. One call per account and source, whichever of its rows is due; the longest unasked first.
        List<Due> due = jdbc.query("""
                select user_id, source from subscription
                where user_id in (select id from app_user where deleted_at is null)
                  and state in ('TRIAL', 'ACTIVE', 'CANCELLED', 'GRACE', 'ON_HOLD')
                  and coalesce(grace_ends_at, period_end) < ? and checked_at < ?
                  and source = any (?)
                group by user_id, source order by min(checked_at), user_id limit ?
                """,
                (rs, i) -> new Due(rs.getObject("user_id", UUID.class), Source.valueOf(rs.getString("source"))),
                now.minus(PAST_END).atOffset(ZoneOffset.UTC), now.minus(NOT_ASKED_FOR).atOffset(ZoneOffset.UTC),
                askable.toArray(String[]::new), MAX_A_RUN);
        int refreshed = 0;
        for (Due d : due) {
            try {
                sync.refresh(d.userId(), d.source());
                refreshed++;
            } catch (RuntimeException e) {
                log.warn("Could not check the {} subscription of account {}; it will be tried again tomorrow",
                        d.source(), d.userId(), e);
            }
        }
        if (refreshed > 0) {
            log.info("The daily subscription check asked about {} accounts", refreshed);
        }
        return refreshed;
    }
}
