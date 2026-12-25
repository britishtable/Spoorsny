package za.kaapspoor.server.social;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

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

/** V29 on a database that stands at V28 with friends and comments already in it, as production's does. */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class FriendsActivityMigrationTest {

    @Autowired PostgreSQLContainer<?> postgres;
    @Autowired JdbcTemplate main;

    @Test
    void itRunsOverV28AndSaysNobodyAskedForTheFriendshipsAlreadyThere() {
        main.execute("drop database if exists at_v28");
        main.execute("create database at_v28");
        String url = postgres.getJdbcUrl().replace("/" + postgres.getDatabaseName(), "/at_v28");
        var source = DataSourceBuilder.create().url(url).username(postgres.getUsername()).password(postgres.getPassword())
                .type(org.springframework.jdbc.datasource.DriverManagerDataSource.class).build();
        Flyway.configure().dataSource(source).target("28").load().migrate();
        JdbcTemplate jdbc = new JdbcTemplate(source);
        UUID[] who = {UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID()};
        for (UUID id : who) {
            jdbc.update("insert into app_user (id, email, display_name, created_at) values (?, ?, 'M', now())", id, id + "@example.com");
        }
        // As the server before this one makes friends, and goes on doing until it is replaced.
        String befriend = "insert into friendship (user_a, user_b, created_at) values (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now())";
        jdbc.update(befriend, who[0], who[1], who[0], who[1]);
        jdbc.update("insert into comment (id, user_id, target_type, target_id, target_user_id, body, created_at)"
                + " values (?, ?, 'HIKE', ?, ?, 'Hello', now())", UUID.randomUUID(), who[0], UUID.randomUUID(), who[1]);

        Flyway.configure().dataSource(source).target("29").load().migrate();
        jdbc.update(befriend, who[0], who[2], who[0], who[2]);

        assertThat(jdbc.queryForObject("select count(*) from friendship where asked_by is null and acceptance_seen_at is null",
                Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from comment where answers_seen_at is null", Integer.class)).isEqualTo(1);
        // Only one of the two can have asked.
        assertThatThrownBy(() -> jdbc.update("update friendship set asked_by = ? where ? in (user_a, user_b)", who[2], who[1]))
                .hasMessageContaining("friendship_asked_by_check");
        main.execute("drop database at_v28");
    }
}
