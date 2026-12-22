package za.kaapspoor.server.route;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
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
 * V10 moves every row on OSM's retired "Nursery Ravine" (osm-7057849) to the guide's Nursery Ravine,
 * which took its place. Flyway has already run it on the empty test database; here it is run again
 * on rows that need it, and on none.
 */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class NurseryRavineMigrationTest {

    static final String OLD = "osm-7057849";
    static final String NEW = "table-mountain--newlands-east--nursery-ravine";

    @Autowired JdbcTemplate jdbc;

    // Only this test's own routes: other tests' routes stay, and none of its rows outlive it.
    @BeforeEach
    @AfterEach
    void clean() {
        TestData.wipe(jdbc);
        jdbc.update("delete from route where id in (?, ?)", OLD, NEW);
    }

    private void migrate() throws Exception {
        String sql = new ClassPathResource("db/migration/V10__nursery_ravine_route_id.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        jdbc.execute(sql);
    }

    private void route(String id, boolean retired) {
        jdbc.update("insert into route (id, title, area, location, location_source, graded, retired_at, updated_at)"
                + " values (?, 'Nursery Ravine', '{Table-Mountain,newlands-east}',"
                + " ST_SetSRID(ST_MakePoint(18.43, -33.99), 4326)::geography, 'osm-match', false,"
                + " case when ? then now() end, now())", id, retired);
    }

    private UUID user() {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at) values (?, ?, 'Hiker', now())",
                id, id + "@example.com");
        return id;
    }

    private UUID hike(UUID user, String routeId) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into hike (id, user_id, route_id, visibility, notes_visibility, client_updated_at,"
                + " revision, received_at, review_note) values (?, ?, ?, 'PRIVATE', 'PRIVATE', now(), 1, now(), 'steep')",
                id, user, routeId);
        return id;
    }

    private void report(UUID user, String routeId) {
        jdbc.update("insert into report (id, user_id, route_id, category, observed_at, received_at)"
                + " values (?, ?, ?, 'OBSTRUCTION', now(), now())", UUID.randomUUID(), user, routeId);
    }

    private int count(String sql) {
        return jdbc.queryForObject(sql, Integer.class);
    }

    @Test
    void movesHikesReviewsAndReportsToTheGuideRouteWhenItIsNotThereYet() throws Exception {
        route(OLD, true);
        UUID u = user();
        UUID h = hike(u, OLD);
        hike(u, null);
        report(u, OLD);

        migrate();

        assertThat(count("select count(*) from hike where route_id = 'osm-7057849'")).isZero();
        assertThat(jdbc.queryForObject("select route_id from hike where id = ?", String.class, h)).isEqualTo(NEW);
        assertThat(jdbc.queryForObject("select review_note from hike where id = ?", String.class, h)).isEqualTo("steep");
        assertThat(count("select count(*) from hike where route_id is null")).isEqualTo(1);
        assertThat(count("select count(*) from report where route_id = '" + NEW + "'")).isEqualTo(1);
        // The new route's row comes first, from the old one, for the foreign key; the loader then refreshes it.
        assertThat(count("select count(*) from route where id = '" + NEW + "' and retired_at is null"
                + " and title = 'Nursery Ravine' and location is not null")).isEqualTo(1);
    }

    @Test
    void keepsTheGuideRouteAsItIsWhenItIsAlreadyThere() throws Exception {
        route(OLD, true);
        route(NEW, false);
        jdbc.update("update route set title = 'Nursery Ravine (guide)' where id = ?", NEW);
        report(user(), OLD);

        migrate();

        assertThat(count("select count(*) from report where route_id = '" + NEW + "'")).isEqualTo(1);
        assertThat(jdbc.queryForObject("select title from route where id = ?", String.class, NEW))
                .isEqualTo("Nursery Ravine (guide)");
    }

    @Test
    void changesNothingWhenNothingIsOnTheOldRoute() throws Exception {
        route(OLD, true);
        hike(user(), null);

        migrate();

        assertThat(count("select count(*) from route where id = '" + NEW + "'")).isZero();
        assertThat(count("select count(*) from route where id = '" + OLD + "' and retired_at is not null")).isEqualTo(1);
    }

    @Test
    void changesNothingOnADatabaseWithoutTheOldRoute() throws Exception {
        int before = count("select count(*) from route");

        migrate();

        assertThat(count("select count(*) from route")).isEqualTo(before);
    }
}
