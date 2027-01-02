package za.kaapspoor.server.premium;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import za.kaapspoor.server.photo.PhotoProperties;
import za.kaapspoor.server.premium.PremiumDtos.PremiumLimits;
import za.kaapspoor.server.premium.PremiumDtos.PremiumResponse;

/**
 * The one place that decides whether an account is premium. It reads the database each time, so a refund
 * or a revoked grant takes effect at once.
 *
 * <p>An account is premium when the mode is not {@code OFF} and it has either a subscription in a state
 * that gives premium, not past its date (or, if it was to renew, not two days past it), and which counts; or a grant that is neither revoked nor ended.
 * A test (sandbox) subscription counts only for an admin or an account with a live {@code TESTER} grant.
 */
@Service
@EnableConfigurationProperties(PremiumProperties.class)
public class PremiumService {

    /** A free hiker may change their free offline map this long after choosing it. */
    static final Duration FREE_REGION_CHANGE_AFTER = Duration.ofDays(30);
    /**
     * Google can take hours to report a renewal, and RevenueCat warns against taking anything away meanwhile: one
     * that was going to renew goes on giving premium this long past its date.
     */
    static final Duration RENEWAL_ALLOWANCE = Duration.ofHours(48);
    /** A closed tester whose tester plan has ended is offered the price again for this long. */
    static final Duration TESTER_PRICE_AFTER_ENDING = Duration.ofDays(60);

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final PremiumProperties properties;
    private final PhotoProperties photos;

    private final ObjectProvider<Cashier> cashiers;

    PremiumService(JdbcTemplate jdbc, Clock clock, PremiumProperties properties, PhotoProperties photos,
            ObjectProvider<Cashier> cashiers) {
        this.photos = photos;
        this.cashiers = cashiers;
        this.jdbc = jdbc;
        this.clock = clock;
        this.properties = properties;
    }

    public PremiumMode mode() {
        return properties.mode();
    }

    /**
     * Whether a phone that is signed out is held to one free offline map: only when anyone may buy premium. Nobody is
     * limited who cannot get it; for an account, that is whether it may buy.
     */
    public boolean signedOutRegionLimit() {
        return properties.mode() == PremiumMode.ON;
    }

    public boolean isPremium(UUID userId) {
        return entitlement(userId).premium();
    }

    /** What the account may store at this moment, by whether it is premium. */
    public PremiumLimits limits(UUID userId) {
        return limits(isPremium(userId));
    }

    private PremiumLimits limits(boolean premium) {
        return premium
                ? new PremiumLimits(photos.perHikePremium(), photos.accountBytesPremium())
                : new PremiumLimits(photos.perHikeFree(), photos.accountBytes());
    }

    /** What the account could store with premium: empty when it has premium, or cannot get it. */
    public Optional<PremiumLimits> premiumWouldAllow(UUID userId) {
        boolean mayBuy = jdbc.query("select role, founding_tester from app_user where id = ? and deleted_at is null",
                (rs, i) -> mayBuy(rs.getString("role"), rs.getBoolean("founding_tester")), userId)
                .stream().findFirst().orElse(false);
        return mayBuy && !isPremium(userId) ? Optional.of(limits(true)) : Optional.empty();
    }

    private boolean mayBuy(String role, boolean tester) {
        return switch (properties.mode()) {
            case OFF -> false;
            case TESTERS -> tester || "ADMIN".equals(role);
            case ON -> true;
        };
    }

    /**
     * Which of these accounts are shown with the supporter badge: premium now by a subscription that is paid for
     * ({@link Sub#paid}), with the badge switched on. Nobody while the mode is OFF.
     */
    public Set<UUID> supporters(Collection<UUID> accounts) {
        if (properties.mode() == PremiumMode.OFF || accounts.isEmpty()) {
            return Set.of();
        }
        Instant now = clock.instant();
        Set<UUID> found = new HashSet<>();
        new NamedParameterJdbcTemplate(jdbc).query("select s.user_id, " + SUB_COLUMNS + " from subscription s"
                        + " join app_user u on u.id = s.user_id"
                        + " where u.id in (:accounts) and u.deleted_at is null and u.show_supporter_badge",
                new MapSqlParameterSource("accounts", accounts), rs -> {
                    Sub sub = sub(rs);
                    if (sub.paid() && sub.gives(now)) {
                        found.add(rs.getObject("user_id", UUID.class));
                    }
                });
        return found;
    }

    /** Kept in every mode, and for an account with no subscription: it says what to do should there be one. */
    void showSupporterBadge(UUID userId, boolean show) {
        jdbc.update("update app_user set show_supporter_badge = ? where id = ? and deleted_at is null", show, userId);
    }

    /**
     * When several things give premium, this reports the subscription with the latest period end, and
     * {@code until} is the latest end of all of them (null if an open grant applies). An account that is
     * not premium but has a live subscription (on hold, say) still has that subscription reported.
     */
    public Entitlement entitlement(UUID userId) {
        Standing s = standing(userId);
        if (s == null) {
            return Entitlement.NONE;
        }
        boolean premium = false;
        boolean open = false;
        boolean paid = false;
        Instant until = null;
        Sub shown = null;
        for (Sub sub : s.counting) {
            if (sub.gives(s.now)) {
                premium = true;
                until = later(until, sub.end());
                paid |= sub.paid();
                shown = shown == null || sub.periodEnd.isAfter(shown.periodEnd) ? sub : shown;
            }
        }
        for (Instant endsAt : s.grantEnds) {
            premium = true;
            if (endsAt == null) {
                open = true;
            } else {
                until = later(until, endsAt);
            }
        }
        if (shown == null) {
            for (Sub sub : s.counting) {
                if (sub.live(s.now) && (shown == null || sub.periodEnd.isAfter(shown.periodEnd))) {
                    shown = sub;
                }
            }
        }
        if (!premium && shown == null) {
            return Entitlement.NONE;
        }
        return new Entitlement(
                premium, premium && !open ? until : null,
                shown == null ? null : shown.state, shown == null ? null : shown.plan,
                shown == null ? null : shown.source,
                shown != null && shown.willRenew, shown != null && (shown.trial || shown.state == SubState.TRIAL),
                shown == null ? null : shown.graceEndsAt, shown == null ? null : shown.periodEnd, paid);
    }

    /** True while any counting subscription is in TRIAL, ACTIVE, CANCELLED (before its period end), GRACE or ON_HOLD. */
    public boolean hasLiveSubscription(UUID userId) {
        Standing s = standing(userId);
        return s != null && s.counting.stream().anyMatch(sub -> sub.live(s.now));
    }

    /**
     * The answer the app and the website are given, or empty when there is no such account (or it is deleted).
     * In mode OFF it says free and cannot buy, for everyone.
     */
    public Optional<PremiumResponse> answer(UUID userId) {
        List<PremiumResponse> found = jdbc.query(
                "select role, founding_tester, trial_used_at, free_region_group, free_region_chosen_at,"
                        + " show_supporter_badge from app_user where id = ? and deleted_at is null",
                (rs, i) -> {
                    Entitlement e = entitlement(userId);
                    boolean tester = rs.getBoolean("founding_tester");
                    boolean mayBuy = mayBuy(rs.getString("role"), tester);
                    Instant chosen = instant(rs.getObject("free_region_chosen_at", OffsetDateTime.class));
                    return new PremiumResponse(
                            e.premium(), e.until(), e.state(), e.plan(), e.source(), e.willRenew(), e.trial(),
                            e.graceEndsAt(), e.periodEnd(),
                            mayBuy && !hasLiveSubscription(userId),
                            playAvailable(),
                            tester,
                            tester && testerPrice(userId),
                            rs.getObject("trial_used_at", OffsetDateTime.class) == null,
                            rs.getString("free_region_group"),
                            chosen == null ? null : chosen.plus(FREE_REGION_CHANGE_AFTER),
                            mayBuy,
                            e.premium() || !mayBuy ? null : endedAt(userId),
                            limits(e.premium()),
                            e.premium() || !mayBuy ? null : limits(true),
                            e.paid() ? rs.getBoolean("show_supporter_badge") : null,
                            clock.instant());
                },
                userId);
        return found.stream().findFirst();
    }

    /**
     * Makes {@code group} the account's free offline map if it has none, or has had another for 30 days. Otherwise
     * nothing changes, and the date of one chosen again is not moved. The rule is in the one statement, so of two
     * phones choosing at once the second is held to the first's choice. Kept in every mode.
     */
    void chooseFreeRegion(UUID userId, String group) {
        OffsetDateTime now = clock.instant().atOffset(ZoneOffset.UTC);
        jdbc.update("update app_user set free_region_group = ?, free_region_chosen_at = ?"
                        + " where id = ? and deleted_at is null and (free_region_group is null"
                        + " or (free_region_group <> ? and (free_region_chosen_at is null or free_region_chosen_at <= ?)))",
                group, now, userId, group, now.minus(FREE_REGION_CHANGE_AFTER));
    }

    /**
     * When an account that is not premium last stopped being so: the latest end of its subscriptions that count and
     * its grants. Null when it never was.
     */
    private Instant endedAt(UUID userId) {
        Standing s = standing(userId);
        if (s == null) {
            return null;
        }
        // least() passes over a null: a grant ends at its date or when it was taken back, whichever came first.
        Instant ended = instant(jdbc.queryForObject(
                "select max(least(ends_at, revoked_at)) from premium_grant where user_id = ?",
                OffsetDateTime.class, userId));
        for (Sub sub : s.counting) {
            ended = ended == null ? sub.ended() : later(ended, sub.ended());
        }
        return ended;
    }

    /** Whether buying through Google Play is open at all: the mode is not OFF, and RevenueCat's keys are set. */
    public boolean playAvailable() {
        return properties.mode() != PremiumMode.OFF
                && cashiers.stream().anyMatch(c -> c.source() == Source.PLAY && c.configured());
    }

    /** For a closed tester: kept while they subscribe, and for a while after it ends or after the launch. */
    private boolean testerPrice(UUID userId) {
        Instant now = clock.instant();
        OffsetDateTime lastEnd = jdbc.queryForObject("select max(case when state in ('EXPIRED', 'REVOKED') then period_end"
                + " else 'infinity' end) from subscription where user_id = ? and plan = 'YEARLY_TESTER'",
                OffsetDateTime.class, userId);
        if (lastEnd != null) {
            return !now.atOffset(ZoneOffset.UTC).isAfter(
                    lastEnd.equals(OffsetDateTime.MAX) ? lastEnd : lastEnd.plus(TESTER_PRICE_AFTER_ENDING));
        }
        return properties.testerOfferUntil() == null || !now.isAfter(properties.testerOfferUntil());
    }

    /**
     * The account's live subscriptions that count, whatever the mode: what the duplicate rule looks at.
     * Empty when there is no such account.
     */
    List<LiveSubscription> liveSubscriptions(UUID userId) {
        Standing s = holdings(userId);
        if (s == null) {
            return List.of();
        }
        return s.counting.stream().filter(sub -> sub.live(s.now))
                .map(sub -> new LiveSubscription(sub.id, sub.source, sub.reference)).toList();
    }

    record LiveSubscription(UUID id, Source source, String reference) {}

    /** What the account holds that could count, or null when nothing can: the mode is OFF, or there is no such account. */
    private Standing standing(UUID userId) {
        return properties.mode() == PremiumMode.OFF ? null : holdings(userId);
    }

    /** As {@link #standing}, without looking at the mode. */
    private Standing holdings(UUID userId) {
        List<String> roles = jdbc.queryForList(
                "select role from app_user where id = ? and deleted_at is null", String.class, userId);
        if (roles.isEmpty()) {
            return null;
        }
        Instant now = clock.instant();
        List<Grant> grants = jdbc.query(
                "select reason, ends_at from premium_grant"
                        + " where user_id = ? and revoked_at is null and (ends_at is null or ends_at >= ?)",
                (rs, i) -> new Grant(rs.getString("reason"), instant(rs.getObject("ends_at", OffsetDateTime.class))),
                userId, now.atOffset(ZoneOffset.UTC));
        boolean sandboxCounts = "ADMIN".equals(roles.get(0)) || grants.stream().anyMatch(g -> "TESTER".equals(g.reason));
        List<Sub> counting = jdbc.query(
                        "select " + SUB_COLUMNS + " from subscription s where s.user_id = ?", (rs, i) -> sub(rs), userId)
                .stream().filter(sub -> !sub.sandbox || sandboxCounts).toList();
        return new Standing(now, counting, grants.stream().map(Grant::endsAt).toList());
    }

    private static final String SUB_COLUMNS = "s.id, s.reference, s.source, s.plan, s.state, s.period_end, s.will_renew,"
            + " s.trial, s.grace_ends_at, s.sandbox, s.updated_at";

    private static Sub sub(ResultSet rs) throws SQLException {
        return new Sub(
                rs.getObject("id", UUID.class), rs.getString("reference"),
                Source.valueOf(rs.getString("source")), Plan.valueOf(rs.getString("plan")),
                SubState.valueOf(rs.getString("state")),
                instant(rs.getObject("period_end", OffsetDateTime.class)),
                rs.getBoolean("will_renew"), rs.getBoolean("trial"),
                instant(rs.getObject("grace_ends_at", OffsetDateTime.class)), rs.getBoolean("sandbox"),
                instant(rs.getObject("updated_at", OffsetDateTime.class)));
    }

    private record Standing(Instant now, List<Sub> counting, List<Instant> grantEnds) {}

    private record Grant(String reason, Instant endsAt) {}

    private record Sub(
            UUID id, String reference, Source source, Plan plan, SubState state, Instant periodEnd, boolean willRenew, boolean trial,
            Instant graceEndsAt, boolean sandbox, Instant updatedAt) {

        /** What is paid for, or allowed after a failed payment, runs to here. */
        Instant end() {
            return state == SubState.GRACE && graceEndsAt != null ? graceEndsAt : periodEnd;
        }

        /** Whether money was paid for it: not in a free week (a cancelled one among them), and not by a test purchase. */
        boolean paid() {
            return state != SubState.TRIAL && !trial && !sandbox;
        }

        /**
         * When it stopped giving premium, for one that no longer does. A hold begins after days of grace that the
         * row no longer holds, so it is counted from when it was heard of. A refund, or one the cashier stopped
         * reporting, ends then too, before its date. The two days a late renewal is allowed are not counted.
         */
        Instant ended() {
            return switch (state) {
                case TRIAL, ACTIVE, CANCELLED, GRACE -> end();
                case ON_HOLD -> updatedAt;
                case EXPIRED, REVOKED -> updatedAt.isBefore(periodEnd) ? updatedAt : periodEnd;
            };
        }

        boolean gives(Instant now) {
            return switch (state) {
                case TRIAL, ACTIVE -> !now.isAfter(willRenew ? periodEnd.plus(RENEWAL_ALLOWANCE) : periodEnd);
                case CANCELLED, GRACE -> !now.isAfter(end());
                case ON_HOLD, EXPIRED, REVOKED -> false;
            };
        }

        boolean live(Instant now) {
            return switch (state) {
                case TRIAL, ACTIVE, GRACE, ON_HOLD -> true;
                case CANCELLED -> !now.isAfter(periodEnd);
                case EXPIRED, REVOKED -> false;
            };
        }
    }

    private static Instant later(Instant a, Instant b) {
        return a == null || b.isAfter(a) ? b : a;
    }

    private static Instant instant(OffsetDateTime t) {
        return t == null ? null : t.toInstant();
    }
}
