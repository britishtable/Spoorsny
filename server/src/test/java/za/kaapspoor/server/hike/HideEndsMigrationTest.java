package za.kaapspoor.server.hike;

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
 * M4: V20 turns "hide the ends" on for every existing hike, and moves each changed hike to a new revision so
 * phones pull the change. Flyway ran it on an empty database; this runs its SQL again over rows like production's.
 */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class HideEndsMigrationTest {

    @Autowired JdbcTemplate jdbc;

    @Test
    void existingHikesHideTheirEndsAndComeBackToPhones() throws Exception {
        TestData.wipe(jdbc);
        UUID user = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at, hike_revision) values (?, 'm@example.com', 'M', now(), 7)", user);
        UUID off = UUID.randomUUID(), on = UUID.randomUUID(), gone = UUID.randomUUID();
        for (Object[] h : new Object[][] {{off, false, 6, null}, {on, true, 7, null}, {gone, false, 5, "now()"}}) {
            jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, client_updated_at, revision, received_at, hide_ends,"
                    + " deleted_at, title) values (?, ?, 'FRIENDS', 'PRIVATE', now(), ?, now(), ?, " + (h[3] == null ? "null" : "now()") + ", 't')",
                    h[0], user, h[2], h[1]);
        }

        String sql = new ClassPathResource("db/migration/V20__hide_ends_on.sql").getContentAsString(StandardCharsets.UTF_8);
        jdbc.execute(sql);

        assertThat(jdbc.queryForObject("select hide_ends from hike where id = ?", Boolean.class, off)).isTrue();
        assertThat(jdbc.queryForObject("select revision from hike where id = ?", Long.class, off)).isEqualTo(8L);
        assertThat(jdbc.queryForObject("select revision from hike where id = ?", Long.class, on)).isEqualTo(7L);
        assertThat(jdbc.queryForObject("select hike_revision from app_user where id = ?", Long.class, user)).isEqualTo(8L);
        // A deleted hike is a tombstone with nothing to show: left as it is.
        assertThat(jdbc.queryForObject("select revision from hike where id = ?", Long.class, gone)).isEqualTo(5L);
        // It made new rows start hidden too. V32 ended that: run again, it leaves the database as it was.
        assertThat(jdbc.queryForObject("select column_default from information_schema.columns"
                + " where table_name = 'hike' and column_name = 'hide_ends'", String.class)).isEqualTo("true");
        jdbc.execute(new ClassPathResource("db/migration/V32__hide_ends_off_by_default.sql").getContentAsString(StandardCharsets.UTF_8));
        assertThat(jdbc.queryForObject("select hide_ends from hike where id = ?", Boolean.class, off)).isTrue();
    }
}
