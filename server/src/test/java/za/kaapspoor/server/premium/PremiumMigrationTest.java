package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.containers.PostgreSQLContainer;
import za.kaapspoor.server.TestcontainersConfig;

/** V28 on a database that stands at V27 with people already in it, as production's does. A fresh one is every other test. */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class PremiumMigrationTest {

    @Autowired PostgreSQLContainer<?> postgres;
    @Autowired JdbcTemplate main;

    @Test
    void itRunsOverV27AndKeepsWhatIsThere() {
        main.execute("drop database if exists at_v27");
        main.execute("create database at_v27");
        String url = postgres.getJdbcUrl().replace("/" + postgres.getDatabaseName(), "/at_v27");
        var source = DataSourceBuilder.create().url(url).username(postgres.getUsername()).password(postgres.getPassword())
                .type(org.springframework.jdbc.datasource.DriverManagerDataSource.class).build();
        Flyway.configure().dataSource(source).target("27").load().migrate();
        JdbcTemplate jdbc = new JdbcTemplate(source);
        UUID user = UUID.randomUUID();
        UUID gone = UUID.randomUUID();
        UUID picture = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, role, avatar_id, created_at)"
                + " values (?, 'm@example.com', 'M', 'ADMIN', ?, now())", user, picture);
        jdbc.update("insert into app_user (id, display_name, created_at, deleted_at) values (?, 'Former member', now(), now())", gone);
        jdbc.update("insert into content_report (id, target_type, target_id, target_user_id, reason, note, created_at,"
                + " resolved_at, resolution) values (gen_random_uuid(), 'USER', ?, ?, 'SPAM', '', now(), now(), 'PICTURE_REMOVED')",
                user, user);

        // As the server runs it: in order, nothing out of turn.
        Flyway after = Flyway.configure().dataSource(source).outOfOrder(false).load();
        after.migrate();
        after.validate();

        assertThat(Arrays.stream(after.info().applied()).map(m -> m.getVersion().getVersion()).toList()).contains("27", "28")
                .containsSubsequence("27", "28");
        assertThat(jdbc.queryForObject("select avatar_id from app_user where id = ?", UUID.class, user)).isEqualTo(picture);
        assertThat(jdbc.queryForObject("select resolution from content_report", String.class)).isEqualTo("PICTURE_REMOVED");
        // Everyone who was there, a deleted account's marker too, starts with no premium and no trial used.
        assertThat(jdbc.queryForObject("select count(*) from app_user where not founding_tester and trial_used_at is null"
                + " and free_region_group is null and free_region_chosen_at is null and show_supporter_badge", Integer.class))
                .isEqualTo(2);
        for (String table : List.of("subscription", "premium_grant", "billing_event", "tester_code", "tester_code_use")) {
            assertThat(jdbc.queryForObject("select count(*) from " + table, Integer.class)).as(table).isZero();
        }
        // Every word the server can write is allowed, for someone who was there before; anything else is not.
        for (Source s : Source.values()) {
            for (Plan p : Plan.values()) {
                for (SubState state : SubState.values()) {
                    insert(jdbc, user, s.name(), p.name(), state.name());
                }
            }
        }
        for (PremiumDtos.GrantReason r : PremiumDtos.GrantReason.values()) {
            jdbc.update("insert into premium_grant (id, user_id, reason, created_at) values (gen_random_uuid(), ?, ?, now())",
                    user, r.name());
        }
        assertThatThrownBy(() -> insert(jdbc, user, "WEB", "YEARLY", "PAUSED")).hasMessageContaining("subscription_state_check");
        main.execute("drop database at_v27");
    }

    private static void insert(JdbcTemplate jdbc, UUID user, String source, String plan, String state) {
        jdbc.update("insert into subscription (id, user_id, source, reference, plan, state, period_end, will_renew,"
                + " started_at, updated_at, checked_at) values (gen_random_uuid(), ?, ?, gen_random_uuid()::text, ?, ?, now(),"
                + " true, now(), now(), now())", user, source, plan, state);
    }
}
