package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static za.kaapspoor.server.premium.PremiumFixtures.at;
import static za.kaapspoor.server.premium.PremiumFixtures.grant;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;
import static za.kaapspoor.server.premium.PremiumFixtures.user;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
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
class PremiumServiceTest {

    @Autowired PremiumService premium;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    private UUID user;
    private Instant now;

    @BeforeEach
    void clean() {
        clock.reset();
        TestData.wipe(jdbc);
        user = user(jdbc);
        now = clock.instant();
    }

    private Instant in(Duration d) {
        return now.plus(d);
    }

    @Test
    void nobodyIsPremiumWithNoRows() {
        assertThat(premium.isPremium(user)).isFalse();
        assertThat(premium.entitlement(user)).isEqualTo(Entitlement.NONE);
        assertThat(premium.hasLiveSubscription(user)).isFalse();
        assertThat(premium.isPremium(UUID.randomUUID())).isFalse();
    }

    @ParameterizedTest
    @EnumSource(SubState.class)
    void eachStateGivesWhatTheTableSays(SubState state) {
        sub(jdbc, user, Source.PLAY, state, in(Duration.ofDays(10)));
        boolean expected = switch (state) {
            case TRIAL, ACTIVE, GRACE, CANCELLED -> true;
            case ON_HOLD, EXPIRED, REVOKED -> false;
        };
        assertThat(premium.isPremium(user)).isEqualTo(expected);
    }

    @Test
    void premiumLastsToThePeriodEndAndNotPast() {
        Instant end = in(Duration.ofDays(3));
        sub(jdbc, user, Source.WEB, SubState.CANCELLED, end);
        UUID granted = user(jdbc);
        grant(jdbc, granted, "SUPPORT", end);

        clock.set(end);
        assertThat(premium.isPremium(user)).isTrue();
        assertThat(premium.isPremium(granted)).isTrue();
        assertThat(premium.entitlement(granted).until()).isEqualTo(end);

        clock.set(end.plusSeconds(1));
        assertThat(premium.isPremium(user)).isFalse();
        assertThat(premium.isPremium(granted)).isFalse();
    }

    @ParameterizedTest
    @EnumSource(value = SubState.class, names = {"TRIAL", "ACTIVE"})
    void aRenewalNotReportedYetKeepsPremiumForTwoDays(SubState state) {
        Instant end = in(Duration.ofDays(3));
        sub(jdbc, user, Source.PLAY, state, end);

        clock.set(end.plus(Duration.ofHours(48)));
        assertThat(premium.isPremium(user)).isTrue();
        assertThat(premium.entitlement(user).periodEnd()).isEqualTo(end);

        clock.set(end.plus(Duration.ofHours(48)).plusSeconds(1));
        assertThat(premium.isPremium(user)).isFalse();
        assertThat(premium.hasLiveSubscription(user)).isTrue();
    }

    @Test
    void oneThatWillNotRenewStopsAtItsDate() {
        String reference = sub(jdbc, user, Source.PLAY, SubState.ACTIVE, in(Duration.ofSeconds(-1)));
        jdbc.update("update subscription set will_renew = false where reference = ?", reference);
        assertThat(premium.isPremium(user)).isFalse();
    }

    @Test
    void graceEndsAtItsOwnDate() {
        Instant graceEnd = in(Duration.ofDays(5));
        sub(jdbc, user, Source.PLAY, Plan.MONTHLY, SubState.GRACE, in(Duration.ofDays(-2)), graceEnd, false, false);

        assertThat(premium.isPremium(user)).isTrue();
        assertThat(premium.entitlement(user).until()).isEqualTo(graceEnd);
        assertThat(premium.entitlement(user).graceEndsAt()).isEqualTo(graceEnd);
        clock.set(graceEnd);
        assertThat(premium.isPremium(user)).isTrue();
        clock.set(graceEnd.plusSeconds(1));
        assertThat(premium.isPremium(user)).isFalse();
    }

    @Test
    void aGrantWithNoEndIsPremiumWithNoUntil() {
        grant(jdbc, user, "OWNER", null);
        Entitlement e = premium.entitlement(user);
        assertThat(e.premium()).isTrue();
        assertThat(e.until()).isNull();
        assertThat(e.state()).isNull();
        assertThat(e.plan()).isNull();
        assertThat(e.source()).isNull();
    }

    @Test
    void anOpenGrantBesideASubscriptionStillHasNoUntil() {
        grant(jdbc, user, "OWNER", null);
        sub(jdbc, user, Source.WEB, SubState.ACTIVE, in(Duration.ofDays(10)));
        Entitlement e = premium.entitlement(user);
        assertThat(e.until()).isNull();
        assertThat(e.source()).isEqualTo(Source.WEB);
    }

    @Test
    void aRevokedGrantIsNot() {
        UUID id = grant(jdbc, user, "SUPPORT", null);
        jdbc.update("update premium_grant set revoked_at = ? where id = ?", at(now), id);
        assertThat(premium.isPremium(user)).isFalse();
    }

    @Test
    void sandboxCountsOnlyForAdminsAndTesters() {
        Instant end = in(Duration.ofDays(10));
        sub(jdbc, user, Source.PLAY, Plan.MONTHLY, SubState.ACTIVE, end, null, false, true);
        assertThat(premium.isPremium(user)).isFalse();
        assertThat(premium.hasLiveSubscription(user)).isFalse();
        assertThat(premium.entitlement(user)).isEqualTo(Entitlement.NONE);

        jdbc.update("update app_user set role = 'ADMIN' where id = ?", user);
        assertThat(premium.isPremium(user)).isTrue();

        jdbc.update("update app_user set role = 'USER' where id = ?", user);
        assertThat(premium.isPremium(user)).isFalse();
        grant(jdbc, user, "TESTER", in(Duration.ofDays(2)));
        Entitlement e = premium.entitlement(user);
        assertThat(e.premium()).isTrue();
        assertThat(e.state()).isEqualTo(SubState.ACTIVE);
        assertThat(e.source()).isEqualTo(Source.PLAY);
        assertThat(e.plan()).isEqualTo(Plan.MONTHLY);
        assertThat(e.until()).isEqualTo(end);
    }

    @Test
    void aSupportGrantDoesNotMakeATestPurchaseCount() {
        sub(jdbc, user, Source.PLAY, Plan.MONTHLY, SubState.ACTIVE, in(Duration.ofDays(10)), null, false, true);
        grant(jdbc, user, "SUPPORT", in(Duration.ofDays(2)));
        Entitlement e = premium.entitlement(user);
        assertThat(e.premium()).isTrue();
        assertThat(e.until()).isEqualTo(in(Duration.ofDays(2)));
        assertThat(e.state()).isNull();
    }

    @Test
    void theLaterOfTwoWins() {
        sub(jdbc, user, Source.PLAY, Plan.MONTHLY, SubState.ACTIVE, in(Duration.ofDays(20)), null, false, false);
        Instant later = in(Duration.ofDays(200));
        sub(jdbc, user, Source.WEB, Plan.YEARLY, SubState.CANCELLED, later, null, false, false);

        Entitlement e = premium.entitlement(user);
        assertThat(e.premium()).isTrue();
        assertThat(e.source()).isEqualTo(Source.WEB);
        assertThat(e.plan()).isEqualTo(Plan.YEARLY);
        assertThat(e.state()).isEqualTo(SubState.CANCELLED);
        assertThat(e.willRenew()).isFalse();
        assertThat(e.until()).isEqualTo(later);
    }

    @Test
    void paidIsFalseInATrialAndForAGrant() {
        sub(jdbc, user, Source.PLAY, Plan.YEARLY, SubState.TRIAL, in(Duration.ofDays(7)), null, true, false);
        Entitlement trial = premium.entitlement(user);
        assertThat(trial.premium()).isTrue();
        assertThat(trial.trial()).isTrue();
        assertThat(trial.paid()).isFalse();

        UUID granted = user(jdbc);
        grant(jdbc, granted, "TESTER", in(Duration.ofDays(7)));
        assertThat(premium.entitlement(granted).premium()).isTrue();
        assertThat(premium.entitlement(granted).paid()).isFalse();

        // The tester's grant makes a test purchase count, and nobody paid for it.
        sub(jdbc, granted, Source.PLAY, Plan.YEARLY, SubState.ACTIVE, in(Duration.ofDays(7)), null, false, true);
        assertThat(premium.entitlement(granted).state()).isEqualTo(SubState.ACTIVE);
        assertThat(premium.entitlement(granted).paid()).isFalse();
    }

    @Test
    void paidIsTrueOnceActive() {
        sub(jdbc, user, Source.WEB, SubState.ACTIVE, in(Duration.ofDays(7)));
        assertThat(premium.entitlement(user).paid()).isTrue();
        assertThat(premium.entitlement(user).trial()).isFalse();
    }

    @Test
    void hasLiveSubscriptionIncludesOnHoldButNotExpired() {
        sub(jdbc, user, Source.PLAY, SubState.ON_HOLD, in(Duration.ofDays(-3)));
        assertThat(premium.hasLiveSubscription(user)).isTrue();
        assertThat(premium.isPremium(user)).isFalse();
        assertThat(premium.entitlement(user).state()).isEqualTo(SubState.ON_HOLD);

        UUID other = user(jdbc);
        sub(jdbc, other, Source.PLAY, SubState.EXPIRED, in(Duration.ofDays(-3)));
        sub(jdbc, other, Source.WEB, SubState.REVOKED, in(Duration.ofDays(30)));
        sub(jdbc, other, Source.WEB, SubState.CANCELLED, in(Duration.ofDays(-1)));
        assertThat(premium.hasLiveSubscription(other)).isFalse();
    }

    @Test
    void aDeletedAccountIsNotPremium() {
        grant(jdbc, user, "OWNER", null);
        jdbc.update("update app_user set deleted_at = now() where id = ?", user);
        assertThat(premium.isPremium(user)).isFalse();
    }

    @Test
    void theModeIsWhatWasSet() {
        assertThat(premium.mode()).isEqualTo(PremiumMode.ON);
    }
}
