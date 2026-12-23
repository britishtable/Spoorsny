package za.spoorsny.app.track;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/**
 * The pocket alerts follow what hiking mode shows on screen (src/lib/hike/ahead.ts, progress.ts,
 * src/lib/position/route-status.ts). The line runs 2 km due north; fixes are placed by metres
 * along it and metres east of it.
 */
public class AlertPlannerTest {
    private static final double LAT0 = -34.0;
    private static final double LON0 = 19.0;
    private static final double M_PER_LAT = 6371008.8 * Math.PI / 180;
    private static final double M_PER_LON = M_PER_LAT * Math.cos(LAT0 * Math.PI / 180);
    private static final AlertPlanner.Settings SETTINGS =
            new AlertPlanner.Settings(50, 150, 500, 40, 30, 50, 150);

    /** 2 km north, a vertex every 500 m. */
    private static double[][] line() {
        double[][] out = new double[5][];
        for (int i = 0; i < 5; i++) out[i] = new double[] {LON0, LAT0 + i * 500 / M_PER_LAT};
        return out;
    }

    private static List<AlertPlanner.Alert> at(AlertPlanner p, double alongM, double eastM, double accuracyM) {
        return p.onFix(LON0 + eastM / M_PER_LON, LAT0 + alongM / M_PER_LAT, accuracyM, 0);
    }

    private static List<AlertPlanner.Alert> at(AlertPlanner p, double alongM) {
        return at(p, alongM, 0, 5);
    }

    /** Walks from `from` to `to` in 10 m steps (both included), collecting every alert. */
    private static List<AlertPlanner.Alert> walk(AlertPlanner p, double from, double to) {
        List<AlertPlanner.Alert> all = new ArrayList<>();
        double step = to >= from ? 10 : -10;
        for (double a = from; step > 0 ? a <= to : a >= to; a += step) {
            List<AlertPlanner.Alert> got = at(p, a);
            assertTrue("at most one alert a fix", got.size() <= 1);
            all.addAll(got);
        }
        return all;
    }

    private static List<AlertPlanner.Item> breakfastAndView() {
        return List.of(
                new AlertPlanner.Item("own-1", "Breakfast Rock", 600, "left", 0),
                new AlertPlanner.Item("vp-1", "Lookout", 653, "right", 1));
    }

    @Test
    public void announcesTheBestItemCloseAheadOnceAndHoldsBackTheNextWithinTheSpacing() {
        AlertPlanner p = new AlertPlanner(line(), true, breakfastAndView(), SETTINGS);
        assertEquals(List.of(), walk(p, 0, 440));
        List<AlertPlanner.Alert> got = at(p, 460);
        assertEquals(List.of(new AlertPlanner.Alert("close", "Breakfast Rock, 140 m ahead, on your left")), got);
        // The viewpoint falls within the same 500 m, so going out it is never announced.
        assertEquals(List.of(), walk(p, 470, 2000));
        // Coming back down, Breakfast Rock is not announced again; the viewpoint, never announced,
        // now is, on the other side (the rule hiking mode follows on the way back).
        assertEquals(List.of(new AlertPlanner.Alert("close", "Lookout, 150 m ahead, on your left")), walk(p, 1990, 0));
    }

    @Test
    public void offRouteAlertsOnceUntilBackOnWithinTheBackOnDistance() {
        AlertPlanner p = new AlertPlanner(line(), false, List.of(), SETTINGS);
        assertEquals(List.of(), walk(p, 0, 300));
        assertEquals(List.of(new AlertPlanner.Alert("off", "Off route by 60 m")), at(p, 310, 60, 5));
        assertEquals(List.of(), at(p, 320, 70, 5));
        // 35 m is not back on (under 30 m is), so going out to 60 m again says nothing.
        assertEquals(List.of(), at(p, 330, 35, 5));
        assertEquals(List.of(), at(p, 340, 60, 5));
        assertEquals(List.of(), at(p, 350, 20, 5));
        assertEquals(List.of(new AlertPlanner.Alert("off", "Off route by 60 m")), at(p, 360, 60, 5));
    }

    @Test
    public void farOffRouteReadsInKilometres() {
        AlertPlanner p = new AlertPlanner(line(), false, List.of(), SETTINGS);
        at(p, 100);
        assertEquals(List.of(new AlertPlanner.Alert("off", "Off route by 1.2 km")), at(p, 110, 1240, 5));
    }

    @Test
    public void aRoughFixIsIgnored() {
        AlertPlanner p = new AlertPlanner(line(), false, breakfastAndView(), SETTINGS);
        walk(p, 0, 400);
        assertEquals(List.of(), at(p, 460, 0, 150));
        assertEquals(List.of(), at(p, 460, 300, 150));
        AlertPlanner.State before = p.state();
        at(p, 500, 500, 101);
        assertEquals(before, p.state());
        // It changed nothing: the next good fix still gets the alert.
        assertEquals(1, at(p, 460).size());
    }

    @Test
    public void nothingIsAlertedBeforeTheHikerFirstJoinsTheLine() {
        AlertPlanner p = new AlertPlanner(line(), false, breakfastAndView(), SETTINGS);
        // Walking up beside the line, 80 m off it: neither off route nor close to anything.
        for (double a = 300; a <= 480; a += 10) assertEquals(List.of(), at(p, a, 80, 5));
        assertEquals(1, at(p, 490).size());
    }

    @Test
    public void aRoughishFixOffTheLineDoesNotJoinWhateverItsAccuracy() {
        AlertPlanner p = new AlertPlanner(line(), false, breakfastAndView(), SETTINGS);
        // 60 m off with 80 m accuracy: within the accuracy, but past the flat 40 m to join.
        assertEquals(List.of(), at(p, 450, 60, 80));
        assertEquals(null, p.state().joinedAt());
        assertEquals(List.of(new AlertPlanner.Alert("close", "Breakfast Rock, 140 m ahead, on your left")), at(p, 460));
    }

    @Test
    public void aFixWithoutAPositionIsIgnored() {
        AlertPlanner p = new AlertPlanner(line(), false, breakfastAndView(), SETTINGS);
        walk(p, 0, 400);
        AlertPlanner.State before = p.state();
        assertEquals(List.of(), p.onFix(Double.NaN, LAT0, 5, 0));
        assertEquals(List.of(), p.onFix(LON0, Double.NaN, 5, 0));
        assertEquals(before, p.state());
    }

    @Test(expected = IllegalArgumentException.class)
    public void anItemOnNeitherSideIsRefused() {
        new AlertPlanner.Item("x", "Somewhere", 100, "ahead", 0);
    }

    @Test
    public void onTheWayBackAnItemHeldBackOnTheWayOutIsAnnouncedOnTheOtherSide() {
        List<AlertPlanner.Item> items = List.of(
                new AlertPlanner.Item("a", "Spring", 63, "left", 0),
                new AlertPlanner.Item("b", "Old Kiln", 513, "left", 1));
        AlertPlanner p = new AlertPlanner(line(), true, items, SETTINGS);
        // Out: the spring from the first fix; the kiln comes within 500 m of walking after it, so is held back.
        List<AlertPlanner.Alert> out = walk(p, 0, 2000);
        assertEquals(List.of(new AlertPlanner.Alert("close", "Spring, 60 m ahead, on your left")), out);
        // Back: the kiln, now on the right; the spring, though far enough on, was announced already.
        List<AlertPlanner.Alert> back = walk(p, 1990, 0);
        assertEquals(List.of(new AlertPlanner.Alert("close", "Old Kiln, 150 m ahead, on your right")), back);
    }

    @Test
    public void turningShortOfTheEndIsAWayBackAfterASteadyFall() {
        List<AlertPlanner.Item> items = List.of(new AlertPlanner.Item("w", "Waterfall", 1203, "right", 0));
        AlertPlanner q = new AlertPlanner(line(), true, items, SETTINGS);
        // Joined at 1400, so the waterfall is behind and only meets the hiker on the way back.
        assertEquals(List.of(), walk(q, 1400, 1500));
        assertEquals("out", q.state().phase());
        assertEquals(List.of(), at(q, 1450));
        assertEquals(List.of(), at(q, 1400));
        assertEquals(List.of(new AlertPlanner.Alert("close", "Waterfall, 140 m ahead, on your left")), at(q, 1340));
        assertEquals("back", q.state().phase());
    }

    @Test
    public void aLoopNeverTurnsSoWalkingBackDoesNotAnnounceWhatIsBehind() {
        List<AlertPlanner.Item> items = List.of(new AlertPlanner.Item("w", "Waterfall", 1203, "right", 0));
        AlertPlanner p = new AlertPlanner(line(), false, items, SETTINGS);
        assertEquals(List.of(), walk(p, 1400, 1500));
        assertEquals(List.of(), walk(p, 1490, 1210));
        assertEquals("out", p.state().phase());
    }

    @Test
    public void aRestoredPlannerDoesNotRepeatAnAlert() {
        AlertPlanner p = new AlertPlanner(line(), true, breakfastAndView(), SETTINGS);
        walk(p, 0, 440);
        assertEquals(1, at(p, 460).size());
        assertEquals(List.of(new AlertPlanner.Alert("off", "Off route by 60 m")), at(p, 470, 60, 5));
        AlertPlanner.State saved = p.state();
        assertTrue(saved.off());

        AlertPlanner q = new AlertPlanner(line(), true, breakfastAndView(), SETTINGS);
        q.restore(saved);
        assertEquals(saved, q.state());
        // Still off: no second off alert; back on and on past the landmark: no second close alert.
        assertEquals(List.of(), at(q, 480, 70, 5));
        assertEquals(List.of(), walk(q, 490, 700));
    }

    @Test
    public void anOutAndBackWayDownDoesNotSnapToTheWayUp() {
        // The line goes up 1 km and comes straight back down beside itself, 10 m to the east.
        double[][] hairpin = new double[][] {
            {LON0, LAT0},
            {LON0, LAT0 + 1000 / M_PER_LAT},
            {LON0 + 10 / M_PER_LON, LAT0 + 1000 / M_PER_LAT},
            {LON0 + 10 / M_PER_LON, LAT0},
        };
        List<AlertPlanner.Item> items = List.of(new AlertPlanner.Item("d", "Bench", 1497, "left", 0));
        AlertPlanner p = new AlertPlanner(hairpin, false, items, SETTINGS);
        for (double a = 0; a <= 1000; a += 10) assertEquals(List.of(), at(p, a, 2, 5));
        // Coming down 4 m east: nearer the way up (4 m) than the way down (6 m), yet read as the way
        // down. The bench, 1497 m along, is then met 150 m ahead; read as the way up it never would be.
        List<AlertPlanner.Alert> got = new ArrayList<>();
        for (double a = 990; a >= 0; a -= 10) got.addAll(at(p, a, 4, 5));
        assertEquals(List.of(new AlertPlanner.Alert("close", "Bench, 150 m ahead, on your left")), got);
    }
}
