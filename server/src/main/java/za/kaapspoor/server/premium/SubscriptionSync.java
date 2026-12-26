package za.kaapspoor.server.premium;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import za.kaapspoor.server.mail.Mailer;
import za.kaapspoor.server.premium.PremiumService.LiveSubscription;

/**
 * Turns what a cashier reports into the account's subscription rows. It always writes the cashier's
 * current answer, never what an event said, so a report that arrives late or twice does no harm.
 */
@Service
public class SubscriptionSync {

    static final String DUPLICATE_SUBJECT = "Two subscriptions on one account";

    private static final Logger log = LoggerFactory.getLogger(SubscriptionSync.class);

    private final Map<Source, Cashier> cashiers = new EnumMap<>(Source.class);
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private final PremiumService premium;
    private final Upcoming upcoming;
    private final Mailer mailer;
    private final Clock clock;
    private final String reportTo;

    SubscriptionSync(List<Cashier> cashiers, JdbcTemplate jdbc, PlatformTransactionManager transactions,
            PremiumService premium, Upcoming upcoming, Mailer mailer, Clock clock,
            @Value("${kaapspoor.moderation.report-to}") String reportTo) {
        for (Cashier cashier : cashiers) {
            if (this.cashiers.put(cashier.source(), cashier) != null) {
                throw new IllegalStateException("Two cashiers for " + cashier.source());
            }
        }
        this.jdbc = jdbc;
        this.transaction = new TransactionTemplate(transactions);
        this.premium = premium;
        this.upcoming = upcoming;
        this.mailer = mailer;
        this.clock = clock;
        this.reportTo = reportTo;
    }

    /** Whether that source has a cashier with its keys set. */
    public boolean canAsk(Source source) {
        Cashier cashier = cashiers.get(source);
        return cashier != null && cashier.configured();
    }

    /**
     * Asks that cashier and writes what it says. Returns the account's entitlement afterwards. With no
     * cashier for the source, or one that is not configured, nothing is asked or written. When the cashier
     * cannot be reached its exception reaches the caller and the rows stay as they were.
     */
    public Entitlement refresh(UUID userId, Source source) {
        ask(userId, source);
        return premium.entitlement(userId);
    }

    /** As {@link #refresh}. @return false when the cashier reported a subscription that is another account's */
    public boolean ask(UUID userId, Source source) {
        // Asked outside the transaction: no row is held locked while waiting on someone else's server.
        return !canAsk(source) || apply(userId, source, cashiers.get(source).fetch(userId));
    }

    /**
     * Writes the given snapshots for the account as that source's whole truth.
     *
     * @return false when one of them is another account's, and was left there
     */
    public boolean apply(UUID userId, Source source, List<SubscriptionSnapshot> now) {
        boolean theirs = Boolean.TRUE.equals(transaction.execute(status -> write(userId, source, now)));
        upcoming.heard(userId, source, theirs ? now : List.of(), clock.instant());
        return theirs;
    }

    private boolean write(UUID userId, Source source, List<SubscriptionSnapshot> snapshots) {
        // One account's reports are written one at a time. A deleted account's row is still there, as a marker.
        if (jdbc.queryForList("select id from app_user where id = ? for update", UUID.class, userId).isEmpty()) {
            log.warn("A cashier reported subscriptions for {}, which is not an account", userId);
            return true;
        }
        OffsetDateTime at = clock.instant().atOffset(ZoneOffset.UTC);
        Set<String> reported = new HashSet<>();
        boolean trial = false;
        boolean allTheirs = true;
        for (SubscriptionSnapshot s : snapshots) {
            reported.add(s.reference());
            if (upsert(userId, source, s, at)) {
                trial |= s.trial();
            } else {
                allTheirs = false;
            }
        }
        // What the cashier no longer reports has ended.
        for (Map<String, Object> row : jdbc.queryForList(
                "select id, reference from subscription where user_id = ? and source = ?"
                        + " and state not in ('EXPIRED', 'REVOKED')", userId, source.name())) {
            if (!reported.contains((String) row.get("reference"))) {
                jdbc.update("update subscription set state = 'EXPIRED', will_renew = false, updated_at = ?,"
                        + " checked_at = ? where id = ?", at, at, row.get("id"));
            }
        }
        if (trial) {
            jdbc.update("update app_user set trial_used_at = ? where id = ? and trial_used_at is null", at, userId);
        }
        markDuplicates(userId);
        return allTheirs;
    }

    /** @return false when the reference belongs to another account, and nothing was written */
    private boolean upsert(UUID userId, Source source, SubscriptionSnapshot s, OffsetDateTime at) {
        OffsetDateTime periodEnd = s.periodEnd().atOffset(ZoneOffset.UTC);
        OffsetDateTime graceEndsAt = s.graceEndsAt() == null ? null : s.graceEndsAt().atOffset(ZoneOffset.UTC);
        OffsetDateTime startedAt = s.startedAt() == null ? at : s.startedAt().atOffset(ZoneOffset.UTC);
        // Tried first, so that two accounts claiming one new reference at the same moment cannot both have it.
        int inserted = jdbc.update("insert into subscription (id, user_id, source, reference, plan, state, period_end,"
                        + " will_renew, trial, grace_ends_at, sandbox, started_at, updated_at, checked_at)"
                        + " values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (source, reference) do nothing",
                UUID.randomUUID(), userId, source.name(), s.reference(), s.plan().name(), s.state().name(), periodEnd,
                s.willRenew(), s.trial(), graceEndsAt, s.sandbox(), startedAt, at, at);
        if (inserted == 1) {
            return true;
        }
        // One whose account has been deleted follows its buyer to their new account.
        if (jdbc.update("update subscription set user_id = ? where source = ? and reference = ? and user_id in"
                + " (select id from app_user where deleted_at is not null)", userId, source.name(), s.reference()) == 1) {
            log.info("{} subscription ending {} moved from a deleted account to {}", source, tail(s.reference()), userId);
        }
        Map<String, Object> row = jdbc.queryForMap(
                "select id, user_id, plan, state, period_end, will_renew, trial, grace_ends_at, sandbox"
                        + " from subscription where source = ? and reference = ?", source.name(), s.reference());
        if (!userId.equals(row.get("user_id"))) {
            log.warn("{} subscription ending {} belongs to account {}; not given to account {}",
                    source, tail(s.reference()), row.get("user_id"), userId);
            return false;
        }
        boolean same = s.plan().name().equals(row.get("plan")) && s.state().name().equals(row.get("state"))
                && s.periodEnd().equals(instant(row.get("period_end")))
                && s.willRenew() == (Boolean) row.get("will_renew") && s.trial() == (Boolean) row.get("trial")
                && Objects.equals(s.graceEndsAt(), instant(row.get("grace_ends_at")))
                && s.sandbox() == (Boolean) row.get("sandbox");
        if (same) {
            jdbc.update("update subscription set checked_at = ? where id = ?", at, row.get("id"));
        } else {
            jdbc.update("update subscription set plan = ?, state = ?, period_end = ?, will_renew = ?, trial = ?,"
                            + " grace_ends_at = ?, sandbox = ?, updated_at = ?, checked_at = ? where id = ?",
                    s.plan().name(), s.state().name(), periodEnd, s.willRenew(), s.trial(), graceEndsAt, s.sandbox(),
                    at, at, row.get("id"));
        }
        return true;
    }

    /**
     * While the account has a live subscription from each source, those rows carry the mark, and the owner
     * is emailed when it is first set. Stopping the web one's renewal is for the code that can talk to Paystack.
     */
    private void markDuplicates(UUID userId) {
        List<LiveSubscription> live = premium.liveSubscriptions(userId);
        boolean both = live.stream().map(LiveSubscription::source).distinct().count() > 1;
        List<UUID> marked = jdbc.queryForList(
                "select id from subscription where user_id = ? and duplicate", UUID.class, userId);
        Set<UUID> wanted = new HashSet<>();
        if (both) {
            live.forEach(l -> wanted.add(l.id()));
        }
        for (UUID id : marked) {
            if (!wanted.contains(id)) {
                jdbc.update("update subscription set duplicate = false where id = ?", id);
            }
        }
        boolean fresh = false;
        for (UUID id : wanted) {
            if (!marked.contains(id)) {
                jdbc.update("update subscription set duplicate = true where id = ?", id);
                fresh = true;
            }
        }
        if (fresh) {
            StringBuilder body = new StringBuilder("Account: " + userId + "\n");
            live.forEach(l -> body.append(l.source()).append(": reference ending ").append(tail(l.reference())).append("\n"));
            body.append("Both are live. Premium stays on; one of them needs refunding.\n");
            sendAfterCommit(body.toString());
        }
    }

    private void sendAfterCommit(String body) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                try {
                    mailer.send(reportTo, DUPLICATE_SUBJECT, body);
                } catch (RuntimeException e) {
                    log.warn("Could not email about two subscriptions on one account; the rows carry the mark", e);
                }
            }
        });
    }

    /** Enough of a reference to find it by, without writing the whole of it to the log. */
    static String tail(String reference) {
        return reference.length() <= 6 ? reference : reference.substring(reference.length() - 6);
    }

    private static Instant instant(Object column) {
        if (column == null) {
            return null;
        }
        return column instanceof OffsetDateTime o ? o.toInstant() : ((java.sql.Timestamp) column).toInstant();
    }
}
