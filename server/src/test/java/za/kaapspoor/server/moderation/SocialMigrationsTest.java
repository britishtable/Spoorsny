package za.kaapspoor.server.moderation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.containers.PostgreSQLContainer;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.moderation.ModerationDtos.Resolution;

/** V26 and V27, one after the other, on a database that stands at V25 with reports already in it, as production's does. */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class SocialMigrationsTest {

    @Autowired PostgreSQLContainer<?> postgres;
    @Autowired JdbcTemplate main;

    @Test
    void theyRunInOrderOverV25AndKeepWhatIsThere() {
        main.execute("drop database if exists at_v25");
        main.execute("create database at_v25");
        String url = postgres.getJdbcUrl().replace("/" + postgres.getDatabaseName(), "/at_v25");
        var source = DataSourceBuilder.create().url(url).username(postgres.getUsername()).password(postgres.getPassword())
                .type(org.springframework.jdbc.datasource.DriverManagerDataSource.class).build();
        Flyway.configure().dataSource(source).target("25").load().migrate();
        JdbcTemplate jdbc = new JdbcTemplate(source);
        UUID user = UUID.randomUUID();
        UUID report = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at) values (?, 'm@example.com', 'M', now())", user);
        jdbc.update("insert into content_report (id, target_type, target_id, target_user_id, reason, note, created_at, resolved_at,"
                + " resolution) values (?, 'USER', ?, ?, 'SPAM', '', now(), now(), 'HIDDEN')", report, user, user);

        Flyway after = Flyway.configure().dataSource(source).target("27").load();
        after.migrate();

        assertThat(Arrays.stream(after.info().applied()).map(m -> m.getVersion().getVersion()).toList()).endsWith("25", "26", "27");
        assertThat(jdbc.queryForObject("select resolution from content_report where id = ?", String.class, report)).isEqualTo("HIDDEN");
        assertThat(jdbc.queryForObject("select avatar_id is null from app_user where id = ?", Boolean.class, user)).isTrue();
        // Every outcome the server can write is allowed, on a report with a comment's text too; anything else is not.
        for (Resolution r : Resolution.values()) {
            jdbc.update("update content_report set resolution = ?, reported_text = 'As it was' where id = ?", r.name(), report);
        }
        assertThatThrownBy(() -> jdbc.update("update content_report set resolution = 'OTHER' where id = ?", report))
                .hasMessageContaining("content_report_resolution_check");
        main.execute("drop database at_v25");
    }
}
