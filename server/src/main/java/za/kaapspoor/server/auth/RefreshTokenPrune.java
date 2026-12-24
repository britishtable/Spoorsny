package za.kaapspoor.server.auth;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Deletes the refresh tokens of sessions that ended by running out. Whole families only, and only when the
 * newest token of the family expired more than {@link #GRACE} ago.
 *
 * <p>A single expired token is not enough: {@link TokenService#refresh} looks at whether a token was used
 * before it looks at its expiry, so a spent token shown again ends the thief's session however old the token
 * is. Were it pruned while its family lives, a phone back after three months could no longer give the thief
 * away. Once every token of the family has expired there is no session left in it to protect.
 *
 * <p>The cost is that a session in steady use keeps its spent tokens for as long as it lives.
 *
 * <p>Safe on two machines at once: each row is locked before it goes and a locked one is passed over, so the
 * two share the work rather than wait on each other, and a second run finds nothing to do.
 */
@Component
public class RefreshTokenPrune {

    private static final Logger log = LoggerFactory.getLogger(RefreshTokenPrune.class);

    /** How long a dead family is still recognised, so a copy of one of its spent tokens still raises the alarm. */
    static final Duration GRACE = Duration.ofDays(30);

    private final JdbcTemplate jdbc;
    private final Clock clock;

    RefreshTokenPrune(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /**
     * Daily, and a little after each start (apart from the media sweep's ten minutes).
     *
     * @return how many tokens were deleted
     */
    @Scheduled(initialDelay = 15 * 60 * 1000L, fixedDelay = 24 * 60 * 60 * 1000L)
    int prune() {
        Timestamp cutoff = Timestamp.from(clock.instant().minus(GRACE));
        int deleted = jdbc.update("delete from refresh_token where id in ("
                + " select t.id from refresh_token t where t.expires_at < ?"
                + " and not exists (select 1 from refresh_token s"
                + " where s.family_id = t.family_id and s.expires_at >= ?)"
                + " for update of t skip locked)", cutoff, cutoff);
        if (deleted > 0) {
            log.info("Deleted {} refresh tokens of sessions long expired", deleted);
        }
        return deleted;
    }
}
