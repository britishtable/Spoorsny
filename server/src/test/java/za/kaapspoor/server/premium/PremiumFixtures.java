package za.kaapspoor.server.premium;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.jdbc.core.JdbcTemplate;

/** Rows for the premium tests, written straight into the tables. */
final class PremiumFixtures {

    private static final AtomicInteger counter = new AtomicInteger();

    private PremiumFixtures() {}

    static UUID user(JdbcTemplate jdbc) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at) values (?, ?, 'Hiker', now())",
                id, "p" + counter.incrementAndGet() + "@premium.example.com");
        return id;
    }

    /** A subscription that renews and is neither a trial nor a test purchase. Returns its reference. */
    static String sub(JdbcTemplate jdbc, UUID user, Source source, SubState state, Instant periodEnd) {
        return sub(jdbc, user, source, Plan.YEARLY, state, periodEnd, null, false, false);
    }

    static String sub(JdbcTemplate jdbc, UUID user, Source source, Plan plan, SubState state, Instant periodEnd,
            Instant graceEndsAt, boolean trial, boolean sandbox) {
        String reference = "ref-" + UUID.randomUUID();
        jdbc.update("insert into subscription (id, user_id, source, reference, plan, state, period_end, will_renew,"
                        + " trial, grace_ends_at, sandbox, started_at, updated_at, checked_at)"
                        + " values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), user, source.name(), reference, plan.name(), state.name(), at(periodEnd),
                state == SubState.ACTIVE || state == SubState.TRIAL || state == SubState.GRACE, trial,
                at(graceEndsAt), sandbox, at(periodEnd.minusSeconds(86_400L * 30)),
                at(periodEnd.minusSeconds(86_400L * 30)), at(periodEnd.minusSeconds(86_400L * 30)));
        return reference;
    }

    /** A grant with the given end (null: open). Returns its id. */
    static UUID grant(JdbcTemplate jdbc, UUID user, String reason, Instant endsAt) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into premium_grant (id, user_id, reason, ends_at, created_at) values (?, ?, ?, ?, now())",
                id, user, reason, at(endsAt));
        return id;
    }

    static OffsetDateTime at(Instant t) {
        return t == null ? null : t.atOffset(ZoneOffset.UTC);
    }
}
