package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.containers.PostgreSQLContainer;
import za.kaapspoor.server.TestcontainersConfig;

/** V30 on a database that stands at V29 with hikes logged by hand already in it, as production's does. */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class HandLoggedMigrationTest {

    @Autowired PostgreSQLContainer<?> postgres;
    @Autowired JdbcTemplate main;

    @Test
    void noHikeAlreadyLoggedIsConfirmedOrChanged() {
        main.execute("drop database if exists at_v29");
        main.execute("create database at_v29");
        String url = postgres.getJdbcUrl().replace("/" + postgres.getDatabaseName(), "/at_v29");
        var source = DataSourceBuilder.create().url(url).username(postgres.getUsername()).password(postgres.getPassword())
                .type(DriverManagerDataSource.class).build();
        Flyway.configure().dataSource(source).target("29").load().migrate();
        JdbcTemplate jdbc = new JdbcTemplate(source);
        UUID owner = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at) values (?, 'a@example.com', 'M', now())", owner);
        // As the server before this one writes them, and goes on doing until it is replaced.
        String log = "insert into hike (id, user_id, visibility, notes_visibility, title, client_updated_at, revision, received_at)"
                + " values (?, ?, ?, 'PRIVATE', 'Echo Valley', now(), 7, now())";
        for (String v : new String[] {"PRIVATE", "FRIENDS", "PUBLIC"}) {
            jdbc.update(log, UUID.randomUUID(), owner, v);
        }
        Flyway.configure().dataSource(source).target("30").load().migrate();
        jdbc.update(log, UUID.randomUUID(), owner, "PUBLIC");

        assertThat(jdbc.queryForObject("select count(*) from hike where not share_confirmed", Integer.class)).isEqualTo(4);
        assertThat(jdbc.queryForList("select visibility from hike where revision = 7 order by visibility", String.class))
                .containsExactly("FRIENDS", "PRIVATE", "PUBLIC", "PUBLIC");
        main.execute("drop database at_v29");
    }
}
