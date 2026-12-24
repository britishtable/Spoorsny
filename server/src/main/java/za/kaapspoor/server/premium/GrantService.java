package za.kaapspoor.server.premium;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.Emails;
import za.kaapspoor.server.premium.PremiumDtos.AdminAccount;
import za.kaapspoor.server.premium.PremiumDtos.AdminSubscription;
import za.kaapspoor.server.premium.PremiumDtos.Grant;
import za.kaapspoor.server.premium.PremiumDtos.GrantReason;
import za.kaapspoor.server.premium.PremiumDtos.GrantWrite;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Premium given without payment, and what the admin sees of an account. Grants can be made in any mode,
 * so they can be prepared while premium is OFF; OFF simply ignores them.
 */
@Service
public class GrantService {

    static final String NO_ACCOUNT = "There's no account with that address.";
    static final String NO_GRANT = "We couldn't find that.";
    static final int MAX_NOTE = 200;
    static final int MAX_LISTED = 50;

    private static final RowMapper<Grant> GRANT = (rs, i) -> new Grant(
            rs.getObject("id", UUID.class), GrantReason.valueOf(rs.getString("reason")),
            instant(rs.getObject("ends_at", OffsetDateTime.class)), rs.getString("note"),
            instant(rs.getObject("created_at", OffsetDateTime.class)),
            instant(rs.getObject("revoked_at", OffsetDateTime.class)));

    private final JdbcTemplate jdbc;
    private final PremiumService premium;
    private final Clock clock;

    GrantService(JdbcTemplate jdbc, PremiumService premium, Clock clock) {
        this.jdbc = jdbc;
        this.premium = premium;
        this.clock = clock;
    }

    /** The account with exactly that email, once trimmed and lower-cased. 404 when there is none, or it is deleted. */
    @Transactional(readOnly = true)
    public AdminAccount find(String email) {
        if (email == null || email.isBlank()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, NO_ACCOUNT);
        }
        List<AdminAccount> found = jdbc.query(
                "select id, display_name, email, founding_tester, trial_used_at from app_user"
                        + " where email = ? and deleted_at is null",
                (rs, i) -> {
                    UUID id = rs.getObject("id", UUID.class);
                    return new AdminAccount(id, rs.getString("display_name"), rs.getString("email"),
                            rs.getBoolean("founding_tester"),
                            instant(rs.getObject("trial_used_at", OffsetDateTime.class)),
                            premium.mode(), premium.entitlement(id), subscriptions(id), grants(id));
                },
                Emails.normalise(email));
        if (found.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, NO_ACCOUNT);
        }
        return found.get(0);
    }

    private List<AdminSubscription> subscriptions(UUID userId) {
        return jdbc.query(
                "select source, plan, state, period_end, will_renew, sandbox, duplicate, reference from subscription"
                        + " where user_id = ? order by period_end desc, id limit " + MAX_LISTED,
                (rs, i) -> new AdminSubscription(
                        Source.valueOf(rs.getString("source")), Plan.valueOf(rs.getString("plan")),
                        SubState.valueOf(rs.getString("state")),
                        instant(rs.getObject("period_end", OffsetDateTime.class)), rs.getBoolean("will_renew"),
                        rs.getBoolean("sandbox"), rs.getBoolean("duplicate"),
                        SubscriptionSync.tail(rs.getString("reference"))),
                userId);
    }

    private List<Grant> grants(UUID userId) {
        return jdbc.query("select id, reason, ends_at, note, created_at, revoked_at from premium_grant"
                + " where user_id = ? order by created_at desc, id limit " + MAX_LISTED, GRANT, userId);
    }

    /** What the admin may give by hand: SUPPORT or OWNER, to a live account, not ending in the past. */
    @Transactional
    public Grant give(GrantWrite w, UUID by) {
        if (w == null || w.userId() == null || w.reason() == null) {
            throw new BadRequestException("A grant needs an account and a reason.");
        }
        if (w.reason() == GrantReason.TESTER) {
            throw new BadRequestException("Tester Premium comes from a tester code.");
        }
        if (w.endsAt() != null && !w.endsAt().isAfter(clock.instant())) {
            throw new BadRequestException("The end date has to be in the future.");
        }
        String note = w.note() == null ? "" : w.note().strip();
        if (note.length() > MAX_NOTE) {
            throw new BadRequestException("Keep the note to " + MAX_NOTE + " characters.");
        }
        if (!Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from app_user where id = ? and deleted_at is null)", Boolean.class, w.userId()))) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, NO_GRANT);
        }
        return grant(w.userId(), w.reason(), w.endsAt(), note, by);
    }

    /**
     * Adds a grant as given, with no checks: callers decide who may have what.
     *
     * @param endsAt null for premium with no end
     * @param by the admin who gave it, or null when a tester code did
     */
    @Transactional
    public Grant grant(UUID userId, GrantReason reason, Instant endsAt, String note, UUID by) {
        UUID id = UUID.randomUUID();
        Instant now = clock.instant();
        jdbc.update("insert into premium_grant (id, user_id, reason, ends_at, note, granted_by, created_at)"
                        + " values (?, ?, ?, ?, ?, ?, ?)",
                id, userId, reason.name(), at(endsAt), note, by, at(now));
        return new Grant(id, reason, endsAt, note, now, null);
    }

    /** Ends a grant now. Ending one that has already been ended changes nothing. 404 for an id that is no grant. */
    @Transactional
    public void revoke(UUID id) {
        int ended = jdbc.update("update premium_grant set revoked_at = ? where id = ? and revoked_at is null",
                at(clock.instant()), id);
        if (ended == 0 && !Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from premium_grant where id = ?)", Boolean.class, id))) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, NO_GRANT);
        }
    }

    private static OffsetDateTime at(Instant t) {
        return t == null ? null : t.atOffset(ZoneOffset.UTC);
    }

    private static Instant instant(OffsetDateTime t) {
        return t == null ? null : t.toInstant();
    }
}
