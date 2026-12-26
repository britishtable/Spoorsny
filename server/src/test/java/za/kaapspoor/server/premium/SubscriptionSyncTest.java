package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static za.kaapspoor.server.premium.PremiumFixtures.user;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig.RecordingMailer;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = "kaapspoor.premium.mode=ON")
class SubscriptionSyncTest {

    @Autowired SubscriptionSync sync;
    @Autowired BillingEvents events;
    @Autowired PremiumService premium;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired RecordingMailer mailer;
    @Autowired @Qualifier("playCashier") FakeCashier play;
    @Autowired @Qualifier("webCashier") FakeCashier web;

    private UUID user;
    private Instant now;

    @BeforeEach
    void clean() {
        clock.reset();
        mailer.sent.clear();
        mailer.failing = false;
        play.reset();
        web.reset();
        TestData.wipe(jdbc);
        user = user(jdbc);
        now = clock.instant();
    }

    private SubscriptionSnapshot snap(String reference, SubState state, Instant periodEnd) {
        boolean renews = state == SubState.ACTIVE || state == SubState.TRIAL;
        return new SubscriptionSnapshot(reference, Plan.YEARLY, state, periodEnd, renews, state == SubState.TRIAL, null,
                false, now.minus(Duration.ofDays(10)));
    }

    private Map<String, Object> row(String reference) {
        return jdbc.queryForMap("select * from subscription where reference = ?", reference);
    }

    private static Instant instant(Object column) {
        return column instanceof OffsetDateTime o ? o.toInstant() : ((java.sql.Timestamp) column).toInstant();
    }

    private int rows() {
        return jdbc.queryForObject("select count(*) from subscription", Integer.class);
    }

    @Test
    void aNewSnapshotBecomesARow() {
        Instant end = now.plus(Duration.ofDays(300));
        sync.apply(user, Source.PLAY, List.of(snap("GPA.1", SubState.ACTIVE, end)));

        Map<String, Object> r = row("GPA.1");
        assertThat(r.get("user_id")).isEqualTo(user);
        assertThat(r.get("source")).isEqualTo("PLAY");
        assertThat(r.get("plan")).isEqualTo("YEARLY");
        assertThat(r.get("state")).isEqualTo("ACTIVE");
        assertThat(instant(r.get("period_end"))).isEqualTo(end);
        assertThat(r.get("will_renew")).isEqualTo(true);
        assertThat(r.get("sandbox")).isEqualTo(false);
        assertThat(r.get("duplicate")).isEqualTo(false);
        assertThat(instant(r.get("started_at"))).isEqualTo(now.minus(Duration.ofDays(10)));
        assertThat(instant(r.get("checked_at"))).isEqualTo(now);
        assertThat(premium.isPremium(user)).isTrue();
    }

    @Test
    void theSameSnapshotTwiceChangesNothingButCheckedAt() {
        SubscriptionSnapshot s = snap("GPA.1", SubState.ACTIVE, now.plus(Duration.ofDays(300)));
        sync.apply(user, Source.PLAY, List.of(s));
        clock.advance(3600);
        sync.apply(user, Source.PLAY, List.of(s));

        assertThat(rows()).isEqualTo(1);
        Map<String, Object> r = row("GPA.1");
        assertThat(instant(r.get("updated_at"))).isEqualTo(now);
        assertThat(instant(r.get("checked_at"))).isEqualTo(now.plusSeconds(3600));
        assertThat(r.get("state")).isEqualTo("ACTIVE");
    }

    @Test
    void aChangedSnapshotUpdatesTheRow() {
        Instant end = now.plus(Duration.ofDays(300));
        sync.apply(user, Source.WEB, List.of(snap("SUB_1", SubState.ACTIVE, end)));
        clock.advance(60);
        sync.apply(user, Source.WEB, List.of(snap("SUB_1", SubState.CANCELLED, end)));

        assertThat(rows()).isEqualTo(1);
        Map<String, Object> r = row("SUB_1");
        assertThat(r.get("state")).isEqualTo("CANCELLED");
        assertThat(r.get("will_renew")).isEqualTo(false);
        assertThat(instant(r.get("updated_at"))).isEqualTo(now.plusSeconds(60));
    }

    @Test
    void anOlderEventAfterANewerOneStillWritesTheCashiersAnswer() {
        Instant end = now.plus(Duration.ofDays(300));
        SubscriptionSnapshot cancelled = snap("GPA.1", SubState.CANCELLED, end);
        // The cashier's truth is B (cancelled), and it has been written.
        play.held.put(user, List.of(cancelled));
        sync.apply(user, Source.PLAY, List.of(cancelled));
        assertThat(events.firstSight(Source.PLAY, "evt-B", "CANCELLATION", user)).isTrue();

        // Event A (the purchase, older) turns up late. Its handler asks the cashier; it does not replay A.
        assertThat(events.firstSight(Source.PLAY, "evt-A", "INITIAL_PURCHASE", user)).isTrue();
        Entitlement after = sync.refresh(user, Source.PLAY);

        assertThat(row("GPA.1").get("state")).isEqualTo("CANCELLED");
        assertThat(after.state()).isEqualTo(SubState.CANCELLED);
        assertThat(after.willRenew()).isFalse();
        assertThat(play.calls.get()).isEqualTo(1);
    }

    @Test
    void aSubscriptionTheCashierForgetsExpires() {
        sync.apply(user, Source.PLAY, List.of(
                snap("GPA.1", SubState.ACTIVE, now.plus(Duration.ofDays(300))),
                snap("GPA.2", SubState.ACTIVE, now.plus(Duration.ofDays(20)))));
        clock.advance(60);
        sync.apply(user, Source.PLAY, List.of(snap("GPA.2", SubState.ACTIVE, now.plus(Duration.ofDays(20)))));

        Map<String, Object> gone = row("GPA.1");
        assertThat(gone.get("state")).isEqualTo("EXPIRED");
        assertThat(gone.get("will_renew")).isEqualTo(false);
        assertThat(instant(gone.get("updated_at"))).isEqualTo(now.plusSeconds(60));
        assertThat(row("GPA.2").get("state")).isEqualTo("ACTIVE");
    }

    @Test
    void theOtherSourcesRowsAreNotTouched() {
        sync.apply(user, Source.WEB, List.of(snap("SUB_1", SubState.ACTIVE, now.plus(Duration.ofDays(300)))));
        sync.apply(user, Source.PLAY, List.of());
        assertThat(row("SUB_1").get("state")).isEqualTo("ACTIVE");
    }

    @Test
    void anExpiredRowIsLeftAlone() {
        sync.apply(user, Source.PLAY, List.of(snap("GPA.1", SubState.REVOKED, now.plus(Duration.ofDays(300)))));
        clock.advance(60);
        sync.apply(user, Source.PLAY, List.of());

        Map<String, Object> r = row("GPA.1");
        assertThat(r.get("state")).isEqualTo("REVOKED");
        assertThat(instant(r.get("updated_at"))).isEqualTo(now);
        assertThat(instant(r.get("checked_at"))).isEqualTo(now);
    }

    @Test
    void anotherAccountsReferenceIsNotTaken() {
        UUID second = user(jdbc);
        SubscriptionSnapshot s = snap("GPA.1", SubState.TRIAL, now.plus(Duration.ofDays(7)));
        sync.apply(user, Source.PLAY, List.of(s));
        sync.apply(second, Source.PLAY, List.of(s));

        assertThat(rows()).isEqualTo(1);
        assertThat(row("GPA.1").get("user_id")).isEqualTo(user);
        assertThat(premium.isPremium(user)).isTrue();
        assertThat(premium.isPremium(second)).isFalse();
        // Nor does someone else's trial use up theirs.
        assertThat(jdbc.queryForObject("select trial_used_at from app_user where id = ?", OffsetDateTime.class, second))
                .isNull();
    }

    @Test
    void theSameReferenceFromTheOtherSourceIsItsOwnRow() {
        sync.apply(user, Source.PLAY, List.of(snap("SAME", SubState.EXPIRED, now)));
        sync.apply(user, Source.WEB, List.of(snap("SAME", SubState.ACTIVE, now.plus(Duration.ofDays(30)))));
        assertThat(rows()).isEqualTo(2);
    }

    @Test
    void aTrialMarksTheAccountOnce() {
        sync.apply(user, Source.PLAY, List.of(snap("GPA.1", SubState.TRIAL, now.plus(Duration.ofDays(7)))));
        Instant first = jdbc.queryForObject("select trial_used_at from app_user where id = ?", OffsetDateTime.class, user)
                .toInstant();
        assertThat(first).isEqualTo(now);

        clock.advance(86_400);
        sync.apply(user, Source.PLAY, List.of(snap("GPA.1", SubState.TRIAL, now.plus(Duration.ofDays(7)))));
        sync.apply(user, Source.WEB, List.of(snap("SUB_9", SubState.TRIAL, now.plus(Duration.ofDays(8)))));
        assertThat(jdbc.queryForObject("select trial_used_at from app_user where id = ?", OffsetDateTime.class, user)
                .toInstant()).isEqualTo(first);
    }

    @Test
    void aPaidSubscriptionLeavesTheTrialUnused() {
        sync.apply(user, Source.PLAY, List.of(snap("GPA.1", SubState.ACTIVE, now.plus(Duration.ofDays(7)))));
        assertThat(jdbc.queryForObject("select trial_used_at from app_user where id = ?", OffsetDateTime.class, user))
                .isNull();
    }

    @Test
    void sandboxIsStoredAndStillDoesNotCount() {
        sync.apply(user, Source.PLAY, List.of(new SubscriptionSnapshot("GPA.test", Plan.MONTHLY, SubState.ACTIVE,
                now.plus(Duration.ofDays(30)), true, false, null, true, now)));

        assertThat(row("GPA.test").get("sandbox")).isEqualTo(true);
        assertThat(premium.isPremium(user)).isFalse();
        assertThat(premium.hasLiveSubscription(user)).isFalse();
    }

    @Test
    void twoLiveOnesAreMarkedAndTheOwnerIsToldOnce() {
        SubscriptionSnapshot onPlay = snap("GPA.3345-1234", SubState.ACTIVE, now.plus(Duration.ofDays(300)));
        SubscriptionSnapshot onWeb = snap("SUB_1", SubState.ACTIVE, now.plus(Duration.ofDays(30)));
        sync.apply(user, Source.PLAY, List.of(onPlay));
        assertThat(row("GPA.3345-1234").get("duplicate")).isEqualTo(false);
        assertThat(mailer.sent).isEmpty();

        sync.apply(user, Source.WEB, List.of(onWeb));
        assertThat(row("GPA.3345-1234").get("duplicate")).isEqualTo(true);
        assertThat(row("SUB_1").get("duplicate")).isEqualTo(true);
        assertThat(mailer.sent).hasSize(1);
        assertThat(mailer.sent.get(0).to()).isEqualTo("developer@studenttrove.co.za");
        assertThat(mailer.sent.get(0).subject()).isEqualTo("Two subscriptions on one account");
        assertThat(mailer.sent.get(0).text()).contains(user.toString(), "ending 5-1234", "SUB_1")
                .doesNotContain("GPA.3345-1234");
        // Premium stays on, to the later of the two dates.
        assertThat(premium.entitlement(user).until()).isEqualTo(now.plus(Duration.ofDays(300)));

        sync.apply(user, Source.WEB, List.of(onWeb));
        sync.apply(user, Source.PLAY, List.of(onPlay));
        assertThat(mailer.sent).hasSize(1);

        sync.apply(user, Source.WEB, List.of(snap("SUB_1", SubState.EXPIRED, now)));
        assertThat(row("GPA.3345-1234").get("duplicate")).isEqualTo(false);
        assertThat(row("SUB_1").get("duplicate")).isEqualTo(false);
        assertThat(mailer.sent).hasSize(1);
    }

    @Test
    void twoFromOneSourceAreNotADuplicate() {
        sync.apply(user, Source.PLAY, List.of(
                snap("GPA.1", SubState.ACTIVE, now.plus(Duration.ofDays(300))),
                snap("GPA.2", SubState.CANCELLED, now.plus(Duration.ofDays(20)))));
        assertThat(row("GPA.1").get("duplicate")).isEqualTo(false);
        assertThat(mailer.sent).isEmpty();
    }

    @Test
    void theRowsAreMarkedEvenWhenTheEmailCannotBeSent() {
        mailer.failing = true;
        sync.apply(user, Source.PLAY, List.of(snap("GPA.1", SubState.ACTIVE, now.plus(Duration.ofDays(300)))));
        sync.apply(user, Source.WEB, List.of(snap("SUB_1", SubState.ACTIVE, now.plus(Duration.ofDays(30)))));
        assertThat(row("SUB_1").get("duplicate")).isEqualTo(true);
    }

    @Test
    void anUnconfiguredCashierIsNeverAsked() {
        play.configured = false;
        play.held.put(user, List.of(snap("GPA.1", SubState.ACTIVE, now.plus(Duration.ofDays(300)))));

        Entitlement e = sync.refresh(user, Source.PLAY);

        assertThat(play.calls.get()).isZero();
        assertThat(rows()).isZero();
        assertThat(e.premium()).isFalse();
        assertThat(sync.canAsk(Source.PLAY)).isFalse();
        assertThat(sync.canAsk(Source.WEB)).isTrue();
    }

    @Test
    void refreshWritesWhatTheCashierHolds() {
        web.held.put(user, List.of(snap("SUB_1", SubState.ACTIVE, now.plus(Duration.ofDays(30)))));
        Entitlement e = sync.refresh(user, Source.WEB);
        assertThat(e.premium()).isTrue();
        assertThat(e.source()).isEqualTo(Source.WEB);
        assertThat(play.calls.get()).isZero();
    }

    @Test
    void aCashierThatThrowsLeavesRowsAsTheyWere() {
        sync.apply(user, Source.PLAY, List.of(snap("GPA.1", SubState.ACTIVE, now.plus(Duration.ofDays(300)))));
        clock.advance(60);
        play.failing = true;

        assertThatThrownBy(() -> sync.refresh(user, Source.PLAY)).isInstanceOf(CashierUnavailableException.class);

        Map<String, Object> r = row("GPA.1");
        assertThat(r.get("state")).isEqualTo("ACTIVE");
        assertThat(instant(r.get("checked_at"))).isEqualTo(now);
    }

    @Test
    void anAccountThatDoesNotExistWritesNothing() {
        sync.apply(UUID.randomUUID(), Source.PLAY, List.of(snap("GPA.1", SubState.ACTIVE, now.plus(Duration.ofDays(3)))));
        assertThat(rows()).isZero();
    }

    @Test
    void firstSightIsTrueOnceThenFalse() {
        assertThat(events.firstSight(Source.PLAY, "evt-1", "RENEWAL", user)).isTrue();
        assertThat(events.firstSight(Source.PLAY, "evt-1", "RENEWAL", user)).isFalse();
        // The same id from the other cashier is a different event, and one about nobody we know is still kept.
        assertThat(events.firstSight(Source.WEB, "evt-1", "charge.success", null)).isTrue();
        assertThat(jdbc.queryForObject("select count(*) from billing_event", Integer.class)).isEqualTo(2);
    }

    @Test
    void firstSightFromTwoThreadsAtOnceIsTrueExactlyOnce() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 20; round++) {
                String id = "evt-race-" + round;
                CountDownLatch go = new CountDownLatch(1);
                Callable<Boolean> seen = () -> {
                    go.await();
                    return events.firstSight(Source.WEB, id, "charge.success", user);
                };
                Future<Boolean> a = pool.submit(seen);
                Future<Boolean> b = pool.submit(seen);
                go.countDown();
                assertThat(List.of(a.get(), b.get())).containsExactlyInAnyOrder(true, false);
            }
        } finally {
            pool.shutdownNow();
        }
    }
}
