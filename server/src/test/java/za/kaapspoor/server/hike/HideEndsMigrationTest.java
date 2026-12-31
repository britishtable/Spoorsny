package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.containers.PostgreSQLContainer;
import za.kaapspoor.server.OldDatabase;
import za.kaapspoor.server.TestcontainersConfig;

/**
 * M4: V20 turns "hide the ends" on for every existing hike, and moves each changed hike to a new revision so
 * phones pull the change. Run on a database that stands at V19 with rows like production's in it.
 */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class HideEndsMigrationTest {

    @Autowired PostgreSQLContainer<?> postgres;
    @Autowired JdbcTemplate main;

    @Test
    void existingHikesHideTheirEndsAndComeBackToPhones() {
        try (OldDatabase old = new OldDatabase(postgres, main, "19")) {
            existingHikesHideTheirEnds(old);
        }
    }

    private static void existingHikesHideTheirEnds(OldDatabase old) {
        JdbcTemplate jdbc = old.jdbc;
        UUID user = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at, hike_revision) values (?, 'm@example.com', 'M', now(), 7)", user);
        UUID off = UUID.randomUUID(), on = UUID.randomUUID(), gone = UUID.randomUUID();
        for (Object[] h : new Object[][] {{off, false, 6, null}, {on, true, 7, null}, {gone, false, 5, "now()"}}) {
            jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, client_updated_at, revision, received_at, hide_ends,"
                    + " deleted_at, title) values (?, ?, 'FRIENDS', 'PRIVATE', now(), ?, now(), ?, " + (h[3] == null ? "null" : "now()") + ", 't')",
                    h[0], user, h[2], h[1]);
        }

        old.migrate("20");

        assertThat(jdbc.queryForObject("select hide_ends from hike where id = ?", Boolean.class, off)).isTrue();
        assertThat(jdbc.queryForObject("select revision from hike where id = ?", Long.class, off)).isEqualTo(8L);
        assertThat(jdbc.queryForObject("select revision from hike where id = ?", Long.class, on)).isEqualTo(7L);
        assertThat(jdbc.queryForObject("select hike_revision from app_user where id = ?", Long.class, user)).isEqualTo(8L);
        // A deleted hike is a tombstone with nothing to show: left as it is.
        assertThat(jdbc.queryForObject("select revision from hike where id = ?", Long.class, gone)).isEqualTo(5L);
        // It made new rows start hidden too. V32 ended that, and changed no hike.
        assertThat(jdbc.queryForObject("select column_default from information_schema.columns"
                + " where table_name = 'hike' and column_name = 'hide_ends'", String.class)).isEqualTo("true");
        old.migrate("32");
        assertThat(jdbc.queryForObject("select hide_ends from hike where id = ?", Boolean.class, off)).isTrue();
    }
}
