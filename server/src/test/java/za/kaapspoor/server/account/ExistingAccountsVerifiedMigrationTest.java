package za.kaapspoor.server.account;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;

/**
 * The owner's decision: every account that exists when the security release deploys counts as verified;
 * accounts made after it must verify by email. Flyway ran V21 on an empty database; this runs its SQL again
 * over rows like production's.
 */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class ExistingAccountsVerifiedMigrationTest {

    @Autowired JdbcTemplate jdbc;

    @Test
    void accountsThatExistAtDeployCountAsVerified() throws Exception {
        TestData.wipe(jdbc);
        UUID live = UUID.randomUUID(), deleted = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, email_verified, display_name, created_at) values (?, 'o@example.com', false, 'O', now())", live);
        jdbc.update("insert into app_user (id, email, email_verified, display_name, created_at, deleted_at)"
                + " values (?, null, false, 'Former member', now(), now())", deleted);

        jdbc.execute(new ClassPathResource("db/migration/V21__existing_accounts_verified.sql").getContentAsString(StandardCharsets.UTF_8));

        assertThat(jdbc.queryForObject("select email_verified from app_user where id = ?", Boolean.class, live)).isTrue();
        // A deleted account keeps no address to vouch for.
        assertThat(jdbc.queryForObject("select email_verified from app_user where id = ?", Boolean.class, deleted)).isFalse();
    }
}
