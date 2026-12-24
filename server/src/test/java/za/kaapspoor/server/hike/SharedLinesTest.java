package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static za.kaapspoor.server.hike.ShareFixtures.at;
import static za.kaapspoor.server.hike.ShareFixtures.run;
import static za.kaapspoor.server.hike.ShareFixtures.wkt;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;

/** The line someone else gets: no part of it within 300 m of where the track starts or ends. */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class SharedLinesTest {

    /** Just under the 300 m of the rule, to leave room for how a distance is rounded on its way back. */
    static final double HIDDEN_M = 299.9;

    @Autowired SharedLines lines;
    @Autowired JdbcTemplate jdbc;

    ShareFixtures f;
    UUID owner;
    UUID friend;

    @BeforeEach
    void setUp() {
        TestData.wipe(jdbc);
        f = new ShareFixtures(jdbc);
        owner = f.user("Owner");
        friend = f.user("Friend");
        f.befriend(owner, friend);
    }

    /** 2 km due north of the known point, a vertex every 50 m. */
    private static List<double[]> north2km() {
        return run(0, 0, 0, 2000, 50);
    }

    private UUID hikeOn(List<double[]> points) {
        return f.hike(owner, "FRIENDS", f.track(owner, wkt(points)));
    }

    private static int points(double[][][] line) {
        int n = 0;
        for (double[][] segment : line) {
            n += segment.length;
        }
        return n;
    }

    @Test
    void ownerGetsTheWholeLine() {
        UUID hike = hikeOn(north2km());
        double[][][] line = lines.lineFor(owner, hike);
        assertThat(line).hasNumberOfRows(1);
        assertThat(line[0]).hasNumberOfRows(41);
        assertThat(f.metresFrom(line, at(0, 0))).isLessThan(0.1);
        assertThat(f.metresFrom(line, at(0, 2000))).isLessThan(0.1);
    }

    @Test
    void friendGetsNoPointWithin300mOfEitherEnd() {
        UUID hike = hikeOn(north2km());
        double[][][] whole = lines.lineFor(owner, hike);
        double[][][] line = lines.lineFor(friend, hike);
        assertThat(line).hasNumberOfRows(1);
        for (double[] p : line[0]) {
            assertThat(f.metresFrom(new double[][][] {{p, p}}, at(0, 0))).isGreaterThan(HIDDEN_M);
            assertThat(f.metresFrom(new double[][][] {{p, p}}, at(0, 2000))).isGreaterThan(HIDDEN_M);
        }
        assertThat(f.metresFrom(line, at(0, 0))).isGreaterThan(HIDDEN_M);
        assertThat(f.metresFrom(line, at(0, 2000))).isGreaterThan(HIDDEN_M);
        // About 600 m shorter: no more is taken than the rule asks, bar the few metres the cut is rounded out by.
        assertThat(f.lengthM(whole) - f.lengthM(line)).isCloseTo(600, within(10.0));
        assertThat(points(line)).isLessThan(points(whole));
    }

    @Test
    void aStraightPieceThroughTheCircleIsCut() {
        // Out to the north, round to the west, then one straight piece from 400 m west to 400 m east of the
        // start, passing 50 m from it, and on to finish 2 km east.
        List<double[]> points = new ArrayList<>(run(0, 0, 0, 1000, 100));
        points.add(at(-400, 1000));
        points.add(at(-400, 50));
        points.add(at(400, 50));
        points.add(at(2000, 50));
        UUID hike = hikeOn(points);
        double[][][] line = lines.lineFor(friend, hike);
        assertThat(line).hasNumberOfRows(2);
        assertThat(f.metresFrom(line, at(0, 0))).isGreaterThan(HIDDEN_M);
        assertThat(f.metresFrom(line, at(2000, 50))).isGreaterThan(HIDDEN_M);
        // Both sides of the gap are still there.
        assertThat(f.metresFrom(line, at(-400, 50))).isLessThan(1);
        assertThat(f.metresFrom(line, at(400, 50))).isLessThan(1);
    }

    @Test
    void aLoopFromHomeIsCutAtBothPasses() {
        // A figure of eight: out north and back through home, out south and back home.
        List<double[]> points = new ArrayList<>(run(0, 0, 0, 1000, 100));
        points.addAll(run(500, 1000, 500, 0, 100));
        points.addAll(run(400, 0, -500, 0, 100));
        points.addAll(run(-500, -100, -500, -1000, 100));
        points.addAll(run(0, -1000, 0, 0, 100));
        UUID hike = hikeOn(points);
        double[][][] whole = lines.lineFor(owner, hike);
        double[][][] line = lines.lineFor(friend, hike);
        assertThat(f.metresFrom(whole, at(0, 0))).isLessThan(0.1);
        assertThat(line).hasNumberOfRows(2);
        assertThat(f.metresFrom(line, at(0, 0))).isGreaterThan(HIDDEN_M);
        // The start, the pass through the middle (both sides of it) and the finish: four times 300 m.
        assertThat(f.lengthM(whole) - f.lengthM(line)).isCloseTo(1200, within(20.0));
    }

    @Test
    void aWalkThatNeverLeavesTheCircleGivesNull() {
        // Due north from the start is also the case GEOS 3.9 gets wrong (it hands the line back uncut), so
        // this passes only because each piece of the cut is measured again.
        UUID hike = hikeOn(run(0, 0, 0, 250, 50));
        assertThat(lines.lineFor(friend, hike)).isNull();
        assertThat(lines.lineFor(owner, hike)).isNotNull();
    }

    @Test
    void hideEndsOffGivesTheWholeLine() {
        UUID hike = hikeOn(north2km());
        jdbc.update("update hike set hide_ends = false where id = ?", hike);
        double[][][] line = lines.lineFor(friend, hike);
        assertThat(points(line)).isEqualTo(41);
        assertThat(f.metresFrom(line, at(0, 0))).isLessThan(0.1);
    }

    @Test
    void aTrackOfAnotherUserGivesNoLine() {
        UUID other = f.user("Other");
        UUID theirs = f.track(other, wkt(north2km()));
        UUID hike = f.hike(owner, "FRIENDS", theirs);
        assertThat(lines.lineFor(friend, hike)).isNull();
        assertThat(lines.lineFor(owner, hike)).isNull();
        assertThat(lines.lineFor(other, hike)).isNull();
    }

    @Test
    void aTrackNotHereYetGivesNoLine() {
        UUID hike = f.hike(owner, "FRIENDS", UUID.randomUUID());
        assertThat(lines.lineFor(friend, hike)).isNull();
        assertThat(lines.lineFor(owner, hike)).isNull();
    }

    @Test
    void aDeletedTrackGivesNoLine() {
        UUID track = f.track(owner, wkt(north2km()));
        UUID hike = f.hike(owner, "FRIENDS", track);
        jdbc.update("update track set deleted_at = now() where id = ?", track);
        assertThat(lines.lineFor(friend, hike)).isNull();
    }

    @Test
    void aHikeWithNoTrackGivesNoLine() {
        assertThat(lines.lineFor(friend, f.hike(owner, "FRIENDS", null))).isNull();
    }
}
