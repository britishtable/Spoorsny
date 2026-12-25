package za.kaapspoor.server.premium;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import za.kaapspoor.server.premium.PremiumDtos.GrantReason;
import za.kaapspoor.server.premium.PremiumDtos.PremiumRecord;
import za.kaapspoor.server.premium.PremiumDtos.RecordedBillingEvent;
import za.kaapspoor.server.premium.PremiumDtos.RecordedGrant;
import za.kaapspoor.server.premium.PremiumDtos.RecordedSubscription;
import za.kaapspoor.server.premium.PremiumDtos.RecordedTesterCode;

/**
 * What is kept about one account's premium, read out for its owner alone. A column or table that a later
 * plan adds belongs here too, and in {@code AccountDeletionService}.
 */
@Service
public class PremiumRecords {

    private final JdbcTemplate jdbc;

    PremiumRecords(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Empty when there is no such account, or it is deleted. */
    @Transactional(readOnly = true)
    public Optional<PremiumRecord> of(UUID userId) {
        return jdbc.query("select founding_tester, trial_used_at, free_region_group, free_region_chosen_at,"
                        + " show_supporter_badge from app_user where id = ? and deleted_at is null",
                (rs, i) -> new PremiumRecord(
                        rs.getBoolean("founding_tester"), instant(rs, "trial_used_at"),
                        rs.getString("free_region_group"), instant(rs, "free_region_chosen_at"),
                        rs.getBoolean("show_supporter_badge"),
                        jdbc.query("select * from subscription where user_id = ? order by started_at, id",
                                (s, n) -> new RecordedSubscription(
                                        Source.valueOf(s.getString("source")), Plan.valueOf(s.getString("plan")),
                                        SubState.valueOf(s.getString("state")), instant(s, "started_at"),
                                        instant(s, "period_end"), s.getBoolean("will_renew"), s.getBoolean("trial"),
                                        instant(s, "grace_ends_at"), s.getBoolean("sandbox"),
                                        SubscriptionSync.tail(s.getString("reference"))), userId),
                        jdbc.query("select * from premium_grant where user_id = ? order by created_at, id",
                                (g, n) -> new RecordedGrant(GrantReason.valueOf(g.getString("reason")),
                                        instant(g, "ends_at"), g.getString("note"), instant(g, "created_at"),
                                        instant(g, "revoked_at")), userId),
                        jdbc.query("select code, used_at from tester_code_use where user_id = ? order by used_at, code",
                                (c, n) -> new RecordedTesterCode(c.getString("code"), instant(c, "used_at")), userId),
                        jdbc.query("select source, type, received_at from billing_event where user_id = ?"
                                        + " order by received_at, event_id",
                                (e, n) -> new RecordedBillingEvent(Source.valueOf(e.getString("source")),
                                        e.getString("type"), instant(e, "received_at")), userId)),
                userId).stream().findFirst();
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime t = rs.getObject(column, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }
}
