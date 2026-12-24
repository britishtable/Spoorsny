package za.kaapspoor.server.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.account.AppUser;
import za.kaapspoor.server.account.AppUserRepository;

@SpringBootTest
@Import({TestcontainersConfig.class, TestClockConfig.class})
@ActiveProfiles("test")
class RefreshTokenPruneTest {

    private static final long DAY = Duration.ofDays(1).toSeconds();

    @Autowired RefreshTokenPrune prune;
    @Autowired TokenService tokens;
    @Autowired AppUserRepository users;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired PlatformTransactionManager transactions;

    private AppUser user;

    @BeforeEach
    void setUp() {
        TestData.wipe(jdbc);
        clock.reset();
        user = users.save(new AppUser("sam@example.com", false, null, "Sam", clock.instant()));
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
        clock.reset();
    }

    private int stored() {
        return jdbc.queryForObject("select count(*) from refresh_token", Integer.class);
    }

    @Test
    void aSessionLongExpiredIsDeletedWhole() {
        tokens.refresh(tokens.issue(user).refreshToken());
        clock.advance(91 * DAY);

        assertThat(prune.prune()).isEqualTo(2);
        assertThat(stored()).isZero();
        assertThat(prune.prune()).isZero();
    }

    @Test
    void aSessionExpiredWithinTheGraceIsKept() {
        tokens.issue(user);
        clock.advance(89 * DAY);

        assertThat(prune.prune()).isZero();
        assertThat(stored()).isEqualTo(1);
    }

    @Test
    void anExpiredSpentTokenOfALiveSessionStillEndsItWhenShownAgain() {
        String stolen = tokens.issue(user).refreshToken();
        String live = tokens.refresh(stolen).refreshToken();
        for (int i = 0; i < 4; i++) {
            clock.advance(50 * DAY);
            live = tokens.refresh(live).refreshToken();
        }

        assertThat(prune.prune()).isZero();
        assertThatThrownBy(() -> tokens.refresh(stolen)).isInstanceOf(InvalidTokenException.class);
        String last = live;
        assertThatThrownBy(() -> tokens.refresh(last)).isInstanceOf(InvalidTokenException.class);
    }

    @Test
    void anotherSessionOfTheSamePersonIsUntouched() {
        tokens.issue(user);
        clock.advance(91 * DAY);
        String now = tokens.issue(user).refreshToken();

        assertThat(prune.prune()).isEqualTo(1);
        assertThat(tokens.refresh(now).refreshToken()).isNotBlank();
    }

    /** What a second machine pruning at the same moment meets: rows the first has locked. */
    @Test
    void rowsAnotherMachineIsDeletingArePassedOverNotWaitedFor() {
        tokens.issue(user);
        tokens.issue(user);
        clock.advance(91 * DAY);
        UUID locked = jdbc.queryForObject("select id from refresh_token limit 1", UUID.class);
        TransactionTemplate other = new TransactionTemplate(transactions);

        Integer deleted = other.execute(tx -> {
            jdbc.queryForList("select id from refresh_token where id = ? for update", locked);
            return java.util.concurrent.CompletableFuture.supplyAsync(prune::prune)
                    .orTimeout(10, java.util.concurrent.TimeUnit.SECONDS).join();
        });

        assertThat(deleted).isEqualTo(1);
        assertThat(prune.prune()).isEqualTo(1);
    }
}
