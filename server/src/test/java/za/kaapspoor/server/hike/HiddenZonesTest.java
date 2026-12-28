package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static za.kaapspoor.server.hike.ShareFixtures.at;
import static za.kaapspoor.server.hike.ShareFixtures.run;
import static za.kaapspoor.server.hike.ShareFixtures.wkt;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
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
 * The hidden ends against someone trying to work out where they are centred: what a viewer can get from many
 * hikes, and that a hike whose zones are missing shows nothing.
 */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class HiddenZonesTest {

    /** Where the visible line stops, from the zone's centre: its radius and the cut's 2 m margin. */
    static final double STOPS_AT_M = 702;
    /** How far a zone's centre is from the point it was made for, at the least and the most. */
    static final double MIN_OFFSET_M = 50;
    static final double MAX_OFFSET_M = 250;
    /** How far the scattered starts of these tests fall from the true one, at most. */
    static final double SCATTER_M = 60;

    @Autowired SharedLines lines;
    @Autowired JdbcTemplate jdbc;

    ShareFixtures f;
    UUID owner;
    UUID friend;
    final Random random = new Random(20261224);

    @BeforeEach
    void setUp() {
        TestData.wipe(jdbc);
        f = new ShareFixtures(jdbc);
        owner = f.user("Owner");
        friend = f.user("Friend");
        f.befriend(owner, friend);
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
    }

    /** A point (metres east, north) as a phone might fix it: up to SCATTER_M off, usually about 25. */
    private double[] scattered(double e, double n) {
        double r = Math.min(SCATTER_M, Math.abs(random.nextGaussian()) * 30);
        double t = random.nextDouble() * 2 * Math.PI;
        return new double[] {e + r * Math.cos(t), n + r * Math.sin(t)};
    }

    /** A loop from about (e, n): out 1.5 to 4 km one way, across, and back another way, ending near the start. */
    private List<double[]> loop(double e, double n) {
        double[] start = scattered(e, n);
        double[] end = scattered(e, n);
        double bearing = random.nextDouble() * 2 * Math.PI;
        double out = 1500 + random.nextDouble() * 2500;
        double turn = 0.5 + random.nextDouble();
        double[] a = {e + out * Math.sin(bearing), n + out * Math.cos(bearing)};
        double[] b = {e + out * Math.sin(bearing + turn), n + out * Math.cos(bearing + turn)};
        List<double[]> points = new ArrayList<>(run(start[0], start[1], a[0], a[1], 40));
        points.addAll(run(a[0], a[1], b[0], b[1], 40));
        points.addAll(run(b[0], b[1], end[0], end[1], 40));
        return points;
    }

    private UUID hikeOn(UUID who, List<double[]> points) {
        return f.hike(who, "PUBLIC", f.track(who, wkt(points)));
    }

    /** [metres east, metres north] of the fixtures' known point. */
    private static double[] metres(double[] lonLat) {
        double[] unit = at(1000, 1000);
        return new double[] {(lonLat[0] - ShareFixtures.LON) / (unit[0] - ShareFixtures.LON) * 1000,
            (lonLat[1] - ShareFixtures.LAT) / (unit[1] - ShareFixtures.LAT) * 1000};
    }

    /** Every place the visible line of the hike stops, in metres. */
    private List<double[]> stops(UUID hike) {
        List<double[]> out = new ArrayList<>();
        for (double[][] piece : lines.lineFor(friend, hike)) {
            out.add(metres(piece[0]));
            out.add(metres(piece[piece.length - 1]));
        }
        return out;
    }

    /** The circle that fits the points best (least squares): [east, north, radius]. */
    static double[] fitCircle(List<double[]> points) {
        // x² + y² = 2ax + 2by + c, solved by the normal equations.
        double[][] m = new double[3][4];
        for (double[] p : points) {
            double[] row = {2 * p[0], 2 * p[1], 1};
            double z = p[0] * p[0] + p[1] * p[1];
            for (int i = 0; i < 3; i++) {
                for (int j = 0; j < 3; j++) {
                    m[i][j] += row[i] * row[j];
                }
                m[i][3] += row[i] * z;
            }
        }
        for (int i = 0; i < 3; i++) {
            int best = i;
            for (int r = i + 1; r < 3; r++) {
                if (Math.abs(m[r][i]) > Math.abs(m[best][i])) {
                    best = r;
                }
            }
            double[] swap = m[i];
            m[i] = m[best];
            m[best] = swap;
            for (int r = 0; r < 3; r++) {
                if (r != i) {
                    double k = m[r][i] / m[i][i];
                    for (int j = i; j < 4; j++) {
                        m[r][j] -= k * m[i][j];
                    }
                }
            }
        }
        double a = m[0][3] / m[0][0];
        double b = m[1][3] / m[1][1];
        return new double[] {a, b, Math.sqrt(m[2][3] / m[2][2] + a * a + b * b)};
    }

    private int zones(UUID who) {
        return jdbc.queryForObject("select count(*) from hide_zone where user_id = ?", Integer.class, who);
    }

    @Test
    void manyHikesFromOneHomeAllStopAtTheSameBoundaryWhichIsNotCentredOnIt() {
        List<double[]> stops = new ArrayList<>();
        for (int i = 0; i < 40; i++) {
            List<double[]> track = loop(0, 0);
            UUID hike = hikeOn(owner, track);
            double[][][] line = lines.lineFor(friend, hike);
            assertThat(f.metresFrom(line, track.get(0))).isGreaterThan(299.9);
            assertThat(f.metresFrom(line, track.get(track.size() - 1))).isGreaterThan(299.9);
            stops.addAll(stops(hike));
        }
        assertThat(zones(owner)).isEqualTo(1);
        assertThat(stops).hasSizeGreaterThanOrEqualTo(80);
        double[] circle = fitCircle(stops);
        assertThat(circle[2]).isCloseTo(STOPS_AT_M, within(3.0));
        for (double[] p : stops) {
            // One boundary: the fortieth hike says nothing the first did not.
            assertThat(Math.hypot(p[0] - circle[0], p[1] - circle[1])).isCloseTo(circle[2], within(3.0));
        }
        assertThat(Math.hypot(circle[0], circle[1]))
                .isBetween(MIN_OFFSET_M - SCATTER_M, MAX_OFFSET_M + SCATTER_M);
    }

    @Test
    void theFittedCentreIsNoGuideToTheTrueStart() {
        // Forty people who start at exactly the known point; the attacker fits a circle for each.
        int people = 40;
        double east = 0;
        double north = 0;
        double total = 0;
        int[] quarter = new int[4];
        int beyondHalf = 0;
        for (int i = 0; i < people; i++) {
            UUID who = f.user("Person " + i);
            List<double[]> stops = new ArrayList<>();
            for (double bearing : new double[] {0.3, 2.3, 4.3}) {
                stops.addAll(stops(hikeOn(who, run(0, 0, 3000 * Math.sin(bearing), 3000 * Math.cos(bearing), 50))).subList(0, 1));
            }
            double[] c = fitCircle(stops);
            double off = Math.hypot(c[0], c[1]);
            assertThat(off).isBetween(MIN_OFFSET_M - 3, MAX_OFFSET_M + 3);
            total += off;
            beyondHalf += off > MAX_OFFSET_M / 2 ? 1 : 0;
            east += c[0];
            north += c[1];
            quarter[(c[0] > 0 ? 1 : 0) + (c[1] > 0 ? 2 : 0)]++;
        }
        // Even over the area, the mean distance is 172 m and four in five lie beyond 125 m; no side is favoured.
        assertThat(total / people).isBetween(130.0, 215.0);
        assertThat(beyondHalf).isGreaterThan(people / 2);
        assertThat(Math.hypot(east, north) / people).isLessThan(110);
        for (int q : quarter) {
            assertThat(q).isPositive();
        }
    }

    @Test
    void theOffsetAtAKnownTrailheadSaysNothingOfTheOneAtHome() {
        double sum = 0;
        int people = 40;
        for (int i = 0; i < people; i++) {
            UUID who = f.user("Person " + i);
            f.track(who, wkt(run(0, 0, 0, 3000, 50)));
            f.track(who, wkt(run(8000, 0, 8000, 3000, 50)));
            List<double[]> centres = jdbc.query("select ST_X(centre::geometry), ST_Y(centre::geometry) from hide_zone"
                            + " where user_id = ? and ST_DWithin(centre, ST_GeogFromText(?), 300) or"
                            + " user_id = ? and ST_DWithin(centre, ST_GeogFromText(?), 300) order by 1",
                    (rs, n) -> metres(new double[] {rs.getDouble(1), rs.getDouble(2)}),
                    who, point(0, 0), who, point(8000, 0));
            assertThat(centres).hasSize(2);
            double[] home = centres.get(0);
            double[] trailhead = {centres.get(1)[0] - 8000, centres.get(1)[1]};
            assertThat(Math.hypot(home[0] - trailhead[0], home[1] - trailhead[1])).isGreaterThan(0.5);
            sum += (home[0] * trailhead[0] + home[1] * trailhead[1])
                    / (Math.hypot(home[0], home[1]) * Math.hypot(trailhead[0], trailhead[1]));
        }
        // The mean cosine of the angle between the two offsets: 1 if one gave the other away, 0 by chance.
        assertThat(Math.abs(sum / people)).isLessThan(0.45);
    }

    private static String point(double e, double n) {
        double[] p = at(e, n);
        return "POINT(" + p[0] + " " + p[1] + ")";
    }

    @Test
    void theDoorOneDayAndTheGateTheNextAreOnePlace() {
        f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        assertThat(zones(owner)).isEqualTo(2);
        f.track(owner, wkt(run(0, 140, 3000, 100, 50)));
        assertThat(zones(owner)).isEqualTo(2);
    }

    @Test
    void anotherPlaceGetsItsOwnZone() {
        f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        f.track(owner, wkt(run(0, 200, 3000, 0, 50)));
        assertThat(zones(owner)).isEqualTo(3);
    }

    @Test
    void twoPeopleFromOneHouseHaveZonesOfTheirOwn() {
        f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        f.track(friend, wkt(run(0, 0, 3000, 0, 50)));
        assertThat(zones(owner)).isEqualTo(2);
        assertThat(zones(friend)).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(distinct ST_AsText(centre)) from hide_zone", Integer.class)).isEqualTo(4);
    }

    @Test
    void savingATrackAgainKeepsItsZones() {
        UUID track = f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        String before = zonesOf(track);
        jdbc.update("update track set line = line, name = 'Renamed' where id = ?", track);
        assertThat(zonesOf(track)).isEqualTo(before);
        assertThat(zones(owner)).isEqualTo(2);
    }

    private String zonesOf(UUID track) {
        return jdbc.queryForObject("select start_zone_id || ' ' || end_zone_id from track where id = ?", String.class, track);
    }

    @Test
    void aTrackWhoseZoneIsMissingShowsOthersNoLine() {
        UUID track = f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        UUID hike = f.hike(owner, "PUBLIC", track);
        assertThat(lines.lineFor(friend, hike)).isNotNull();
        for (String column : new String[] {"start_zone_id", "end_zone_id"}) {
            jdbc.update("update track set " + column + " = null where id = ?", track);
            assertThat(lines.lineFor(friend, hike)).isNull();
            assertThat(lines.lineFor(owner, hike)).isNotNull();
            jdbc.update("update track set line = line where id = ?", track);
            assertThat(lines.lineFor(friend, hike)).isNotNull();
        }
    }

    @Test
    void aZoneThatDoesNotCoverTheEndShowsOthersNoLine() {
        UUID track = f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        UUID hike = f.hike(owner, "PUBLIC", track);
        // Someone else's zone, and one that has come away from the end it is for.
        f.track(friend, wkt(run(0, 0, 3000, 0, 50)));
        jdbc.update("update track set start_zone_id = (select min(id) from hide_zone where user_id = ?) where id = ?", friend, track);
        assertThat(lines.lineFor(friend, hike)).isNull();
        jdbc.update("update track set line = line where id = ?", track);
        assertThat(lines.lineFor(friend, hike)).isNotNull();
        jdbc.update("update hide_zone set centre = ST_Project(centre, 1000, 0) where id = (select start_zone_id from track where id = ?)", track);
        assertThat(lines.lineFor(friend, hike)).isNull();
    }

    @Test
    void whenAZoneCannotBeMadeTheTrackIsStillSavedAndOthersSeeNoLine() {
        jdbc.execute("alter function hide_zone_for(uuid, geography, bigint) rename to hide_zone_for_away");
        UUID track;
        try {
            track = f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        } finally {
            jdbc.execute("alter function hide_zone_for_away(uuid, geography, bigint) rename to hide_zone_for");
        }
        UUID hike = f.hike(owner, "PUBLIC", track);
        assertThat(lines.lineFor(friend, hike)).isNull();
        assertThat(lines.lineFor(owner, hike)).isNotNull();
        // The next time the track is written it gets them.
        jdbc.update("update track set line = line where id = ?", track);
        assertThat(lines.lineFor(friend, hike)).isNotNull();
    }

    @Test
    void theSpotIsForgottenWithTheLastTrackThatUsedItAndTheBoundaryIsNot() {
        UUID first = f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        UUID second = f.track(owner, wkt(run(10, 0, 3000, 10, 50)));
        jdbc.update("update track set deleted_at = now(), line = null where id = ?", first);
        assertThat(anchors()).isEqualTo(2);
        jdbc.update("update track set deleted_at = now(), line = null where id = ?", second);
        assertThat(zones(owner)).isEqualTo(2);
        assertThat(anchors()).isZero();
        assertThat(zonesOf(second)).isNull();
        // A later hike from the same place is cut where the deleted ones were.
        for (int i = 0; i < 10; i++) {
            double[] s = scattered(0, 0);
            double[] e = scattered(3000, 0);
            f.track(owner, wkt(run(s[0], s[1], e[0], e[1], 50)));
        }
        assertThat(zones(owner)).isEqualTo(2);
    }

    private int anchors() {
        return jdbc.queryForObject("select count(*) from hide_zone where anchor is not null", Integer.class);
    }

    @Test
    void tracksFromBeforeZonesGetTheirsWhenTheMigrationRuns() throws Exception {
        List<UUID> hikes = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            hikes.add(hikeOn(owner, loop(0, 0)));
        }
        UUID noLine = f.track(owner, wkt(run(0, 0, 3000, 0, 50)));
        jdbc.update("update track set line = null where id = ?", noLine);
        // The tables as they were before the migration, with these rows in them.
        jdbc.execute("drop trigger hike_map_picture_stale on track");
        jdbc.execute("alter table track drop column start_zone_id, drop column end_zone_id");
        jdbc.execute("drop trigger track_hide_zones on track");
        jdbc.execute("drop function track_hide_zones(), hide_zone_for(uuid, geography, bigint), hide_zone_random()");
        jdbc.execute("drop table hide_zone");
        jdbc.execute(new ClassPathResource("db/migration/V25__hide_zones.sql").getContentAsString(StandardCharsets.UTF_8));
        // V31's triggers on the columns and the table that went are put back, for the tests that use this database next.
        String later = new ClassPathResource("db/migration/V31__hike_map_picture.sql").getContentAsString(StandardCharsets.UTF_8);
        List<String> triggers = Pattern.compile("create trigger hike_map_picture_stale after update on (track|hide_zone)[^;]+;")
                .matcher(later).results().map(MatchResult::group).toList();
        assertThat(triggers).hasSize(2);
        triggers.forEach(jdbc::execute);

        assertThat(jdbc.queryForObject("select count(*) from track where line is not null"
                + " and (start_zone_id is null or end_zone_id is null)", Integer.class)).isZero();
        assertThat(zones(owner)).isEqualTo(1);
        for (UUID hike : hikes) {
            double[][][] line = lines.lineFor(friend, hike);
            assertThat(line).isNotNull();
            assertThat(f.metresFrom(line, at(0, 0))).isGreaterThan(300 - SCATTER_M);
        }
    }
}
