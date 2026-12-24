package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static za.kaapspoor.server.premium.PremiumFixtures.at;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;
import static za.kaapspoor.server.premium.PremiumFixtures.user;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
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

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = "kaapspoor.premium.mode=ON")
class SubscriptionCheckTest {

    @Autowired SubscriptionCheck check;
    @Autowired PremiumService premium;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired @Qualifier("playCashier") FakeCashier play;
    @Autowired @Qualifier("webCashier") FakeCashier web;

    private Instant now;

    @BeforeEach
    void clean() {
        clock.reset();
        play.reset();
        web.reset();
        TestData.wipe(jdbc);
        now = clock.instant();
    }

    /** A row whose period ended that long ago and which was last asked about that long ago. Returns its reference. */
    private String row(UUID user, Source source, SubState state, Duration endedAgo, Duration checkedAgo) {
        String reference = sub(jdbc, user, source, state, now.minus(endedAgo));
        jdbc.update("update subscription set checked_at = ? where reference = ?", at(now.minus(checkedAgo)), reference);
        return reference;
    }

    private String state(String reference) {
        return jdbc.queryForObject("select state from subscription where reference = ?", String.class, reference);
    }

    private Instant checkedAt(String reference) {
        return jdbc.queryForObject("select checked_at from subscription where reference = ?",
                java.time.OffsetDateTime.class, reference).toInstant();
    }

    @Test
    void aSubscriptionADayPastItsEndIsAskedAbout() {
        UUID user = user(jdbc);
        String reference = row(user, Source.PLAY, SubState.ACTIVE, Duration.ofHours(25), Duration.ofDays(3));
        // The cashier holds nothing for the account any more: it has expired.

        assertThat(check.runOnce()).isEqualTo(1);

        assertThat(play.calls.get()).isEqualTo(1);
        assertThat(web.calls.get()).isZero();
        assertThat(state(reference)).isEqualTo("EXPIRED");
        assertThat(premium.hasLiveSubscription(user)).isFalse();
    }

    @Test
    void aRenewalTheReportOfWhichWasLostIsFound() {
        UUID user = user(jdbc);
        String reference = row(user, Source.WEB, SubState.ACTIVE, Duration.ofHours(30), Duration.ofDays(2));
        Instant renewedTo = now.plus(Duration.ofDays(29));
        web.held.put(user, List.of(new SubscriptionSnapshot(reference, Plan.YEARLY, SubState.ACTIVE, renewedTo, true,
                false, null, false, now.minus(Duration.ofDays(31)))));
        assertThat(premium.isPremium(user)).isFalse();

        assertThat(check.runOnce()).isEqualTo(1);

        assertThat(premium.isPremium(user)).isTrue();
        assertThat(premium.entitlement(user).until()).isEqualTo(renewedTo);
    }

    @Test
    void oneStillInsideItsPeriodIsNotAsked() {
        UUID user = user(jdbc);
        row(user, Source.PLAY, SubState.ACTIVE, Duration.ofDays(-5), Duration.ofDays(3));
        // Past its end, but by less than a day: the cashier's own report is still expected.
        row(user(jdbc), Source.PLAY, SubState.ACTIVE, Duration.ofHours(23), Duration.ofDays(3));
        // In grace to a later date.
        String grace = row(user(jdbc), Source.PLAY, SubState.GRACE, Duration.ofDays(3), Duration.ofDays(3));
        jdbc.update("update subscription set grace_ends_at = ? where reference = ?", at(now.plus(Duration.ofDays(2))), grace);
        // Ended and known to be.
        row(user(jdbc), Source.PLAY, SubState.EXPIRED, Duration.ofDays(9), Duration.ofDays(9));

        assertThat(check.runOnce()).isZero();
        assertThat(play.calls.get()).isZero();
    }

    @Test
    void oneAskedAboutTwoHoursAgoIsNotAskedAgain() {
        row(user(jdbc), Source.PLAY, SubState.ON_HOLD, Duration.ofDays(4), Duration.ofHours(2));
        assertThat(check.runOnce()).isZero();
        assertThat(play.calls.get()).isZero();

        clock.advance(Duration.ofHours(19).toSeconds());
        assertThat(check.runOnce()).isEqualTo(1);
    }

    @Test
    void oneAccountFailingDoesNotStopTheNext() {
        UUID failing = user(jdbc);
        UUID fine = user(jdbc);
        String stuck = row(failing, Source.PLAY, SubState.ACTIVE, Duration.ofDays(2), Duration.ofDays(5));
        String asked = row(fine, Source.PLAY, SubState.ACTIVE, Duration.ofDays(2), Duration.ofDays(4));
        play.failingFor = failing;

        assertThat(check.runOnce()).isEqualTo(1);

        assertThat(play.calls.get()).isEqualTo(2);
        assertThat(state(stuck)).isEqualTo("ACTIVE");
        assertThat(checkedAt(stuck)).isEqualTo(now.minus(Duration.ofDays(5)));
        assertThat(state(asked)).isEqualTo("EXPIRED");
    }

    @Test
    void twoRowsOfOneAccountAndSourceMakeOneCall() {
        UUID user = user(jdbc);
        row(user, Source.PLAY, SubState.ACTIVE, Duration.ofDays(2), Duration.ofDays(5));
        row(user, Source.PLAY, SubState.CANCELLED, Duration.ofDays(3), Duration.ofDays(4));
        row(user, Source.WEB, SubState.ACTIVE, Duration.ofDays(2), Duration.ofDays(4));

        assertThat(check.runOnce()).isEqualTo(2);
        assertThat(play.calls.get()).isEqualTo(1);
        assertThat(web.calls.get()).isEqualTo(1);
    }

    @Test
    void aRowWhoseCashierIsNotConfiguredIsSkippedAndItsCheckedAtLeftAlone() {
        play.configured = false;
        String reference = row(user(jdbc), Source.PLAY, SubState.ACTIVE, Duration.ofDays(2), Duration.ofDays(5));
        String onWeb = row(user(jdbc), Source.WEB, SubState.ACTIVE, Duration.ofDays(2), Duration.ofDays(5));

        assertThat(check.runOnce()).isEqualTo(1);

        assertThat(play.calls.get()).isZero();
        assertThat(state(reference)).isEqualTo("ACTIVE");
        assertThat(checkedAt(reference)).isEqualTo(now.minus(Duration.ofDays(5)));
        assertThat(state(onWeb)).isEqualTo("EXPIRED");
    }

    @Test
    void theScheduledRunSwallowsAFailure() {
        row(user(jdbc), Source.PLAY, SubState.ACTIVE, Duration.ofDays(2), Duration.ofDays(5));
        play.failing = true;
        check.scheduledCheck();
        assertThat(play.calls.get()).isEqualTo(1);
    }
}
