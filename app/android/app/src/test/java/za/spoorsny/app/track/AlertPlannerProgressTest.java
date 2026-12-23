package za.spoorsny.app.track;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

/**
 * The planner follows the line as hiking mode's stepProgress does, so the pocket and the screen
 * agree on loops and zigzags. The cases mirror src/lib/hike/progress.test.ts: 'a loop walked
 * against the way it is drawn' and 'the zigzags below the top of Skeleton Gorge'.
 */
public class AlertPlannerProgressTest {
    private static final double LON = 18.4;
    private static final double LAT = -34;
    private static final double M_PER_DEG = 6371008.8 * Math.PI / 180;
    private static final AlertPlanner.Settings SETTINGS =
            new AlertPlanner.Settings(50, 150, 500, 40, 30, 50, 150);

    /** A point `north` metres up and `east` metres across from the fixture's origin. */
    private static double[] at(double north, double east) {
        return new double[] {LON + east / (M_PER_DEG * Math.cos(LAT * Math.PI / 180)), LAT + north / M_PER_DEG};
    }

    private static double metres(double[] a, double[] b) {
        double rad = Math.PI / 180;
        double dLat = (b[1] - a[1]) * rad;
        double dLon = (b[0] - a[0]) * rad;
        double h = Math.pow(Math.sin(dLat / 2), 2)
                + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.pow(Math.sin(dLon / 2), 2);
        return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
    }

    private static double total(double[][] line) {
        double t = 0;
        for (int i = 1; i < line.length; i++) t += metres(line[i - 1], line[i]);
        return t;
    }

    /** pointAtDistance: the point `m` metres along the line. */
    private static double[] along(double[][] line, double m) {
        double done = 0;
        for (int i = 1; i < line.length; i++) {
            double seg = metres(line[i - 1], line[i]);
            if (done + seg >= m && seg > 0) {
                double t = (m - done) / seg;
                return new double[] {
                    line[i - 1][0] + t * (line[i][0] - line[i - 1][0]),
                    line[i - 1][1] + t * (line[i][1] - line[i - 1][1])
                };
            }
            done += seg;
        }
        return line[line.length - 1];
    }

    private static List<AlertPlanner.Alert> fix(AlertPlanner p, double[] point, double accuracyM) {
        return p.onFix(point[0], point[1], accuracyM, 0);
    }

    private static void near(String what, double expected, double actual) {
        assertTrue(what + ": " + actual + " is not near " + expected, Math.abs(actual - expected) < 3);
    }

    // ---- A loop walked against the way it is drawn ----

    /** A 1 km square, drawn north first and back to the start from the east: 4 km round. */
    private static final double[][] SQUARE = {at(0, 0), at(1000, 0), at(1000, 1000), at(0, 1000), at(0, 0)};
    private static final double ROUND = total(SQUARE);

    private static AlertPlanner loop(List<AlertPlanner.Item> items) {
        return new AlertPlanner(SQUARE, false, true, items, SETTINGS);
    }

    /** `m` metres round the square the way it is NOT drawn: east first. */
    private static double[] against(double m) {
        return along(SQUARE, ROUND - m);
    }

    /** `m` metres round the square the way it is drawn. */
    private static double[] drawn(double m) {
        return along(SQUARE, m);
    }

    /** Each step through a stored state, as a restarted service would carry on. */
    private static AlertPlanner reloaded(AlertPlanner p, List<AlertPlanner.Item> items) {
        AlertPlanner q = loop(items);
        q.restore(p.state());
        return q;
    }

    @Test
    public void aLoopWalkedAgainstItsDrawingCountsTheWayTheHikerGoesTurningRoundOnce() {
        AlertPlanner p = loop(List.of());
        fix(p, against(0), 10);
        fix(p, against(50), 10);
        assertTrue(p.isReversed());
        near("done", 50, p.doneM());
        p = reloaded(p, List.of());
        fix(p, against(400), 10);
        fix(p, against(1500), 10);
        assertTrue("turned round once only", p.isReversed());
        near("done", 1500, p.doneM());
        near("along", 1500, p.alongM());
    }

    @Test
    public void aLoopWalkedTheWayItIsDrawnIsNotTurnedRound() {
        AlertPlanner p = loop(List.of());
        for (double m : new double[] {0, 50, 400, 1500}) fix(p, drawn(m), 10);
        assertFalse(p.isReversed());
        near("done", 1500, p.doneM());
    }

    @Test
    public void aLoopCountsFromWhereTheHikerJoinedPartwayRound() {
        AlertPlanner p = loop(List.of());
        fix(p, drawn(2000), 10);
        fix(p, drawn(1950), 10);
        assertTrue(p.isReversed());
        near("done", 50, p.doneM());
        fix(p, drawn(1700), 10);
        near("done", 300, p.doneM());
    }

    @Test
    public void aRoughFixThatJumpsFurtherThanDirMDoesNotSettleTheWayRound() {
        AlertPlanner p = loop(List.of());
        fix(p, against(0), 10);
        fix(p, against(40), 60);
        assertFalse(p.isReversed());
        assertNotNull(p.state().netM());
        fix(p, against(70), 10);
        assertTrue(p.isReversed());
        assertNull(p.state().netM());
    }

    @Test
    public void aLoopWaitsForTheFirstMetresToSettleWhichWayRoundItIs() {
        AlertPlanner p = loop(List.of());
        fix(p, against(0), 10);
        fix(p, against(10), 10);
        assertFalse(p.isReversed());
        near("done", 10, p.doneM());
    }

    @Test
    public void onALoopWalkedBackwardsTheLandmarksComeTheWayWalkedOnTheirOtherSide() {
        // 300 m round against the drawing: as drawn, 3700 m along, on its left.
        List<AlertPlanner.Item> items = List.of(new AlertPlanner.Item("b", "Bench", ROUND - 300, "left", 0));
        AlertPlanner p = loop(items);
        List<AlertPlanner.Alert> got = new ArrayList<>();
        // Nothing while the way round is unknown (inFront is empty while netM is set), even close by.
        for (double m = 0; m <= 20; m += 10) got.addAll(fix(p, against(m), 5));
        assertEquals(List.of(), got);
        for (double m = 30; m <= 600; m += 10) got.addAll(fix(p, against(m), 5));
        assertEquals(List.of(new AlertPlanner.Alert("close", "Bench, 140 m ahead, on your right")), got);
    }

    @Test
    public void aLoopWalkedAsDrawnAnnouncesWhatIsAheadAsDrawn() {
        List<AlertPlanner.Item> items = List.of(new AlertPlanner.Item("b", "Bench", 300, "left", 0));
        AlertPlanner p = loop(items);
        List<AlertPlanner.Alert> got = new ArrayList<>();
        for (double m = 0; m <= 600; m += 10) got.addAll(fix(p, drawn(m), 5));
        assertEquals(List.of(new AlertPlanner.Alert("close", "Bench, 140 m ahead, on your left")), got);
    }

    @Test
    public void aStateTurnedRoundIsKeptWhenThePageSendsTheLoopTurnedRoundToo() {
        AlertPlanner p = loop(List.of());
        fix(p, against(0), 10);
        fix(p, against(100), 10);
        AlertPlanner.State st = p.state();
        assertTrue(st.reversed());
        double[][] turned = new double[SQUARE.length][];
        for (int i = 0; i < SQUARE.length; i++) turned[i] = SQUARE[SQUARE.length - 1 - i];
        AlertPayload old = new AlertPayload("h", SQUARE, false, true, List.of(), SETTINGS, null);
        AlertPayload next = new AlertPayload("h", turned, false, true, List.of(), SETTINGS, null);
        AlertPlanner.State kept = AlertPayload.carried(old, st, next);
        assertFalse("already the way the page's line runs", kept.reversed());
        AlertPlanner q = next.planner(kept);
        fix(q, against(300), 10);
        assertFalse(q.isReversed());
        near("done", 300, q.doneM());
        assertEquals(st, AlertPayload.carried(old, st, old));
        assertNull(AlertPayload.carried(old, st,
                new AlertPayload("h", new double[][] {at(0, 0), at(500, 0)}, false, false, List.of(), SETTINGS, null)));
    }

    // ---- The zigzags below the top of Skeleton Gorge ----

    /** The real line, from data/route-lines.geojson: just below the top it doubles back in switchbacks. */
    private static double[][] gorge() throws IOException, JSONException {
        String text = new String(Files.readAllBytes(Paths.get("../../../data/route-lines.geojson")), StandardCharsets.UTF_8);
        JSONArray features = new JSONObject(text).getJSONArray("features");
        for (int i = 0; i < features.length(); i++) {
            JSONObject f = features.getJSONObject(i);
            if (!"table-mountain--newlands-east--skeleton-gorge".equals(f.getJSONObject("properties").optString("routeId"))) continue;
            JSONArray coords = f.getJSONObject("geometry").getJSONArray("coordinates");
            double[][] line = new double[coords.length()][];
            for (int k = 0; k < coords.length(); k++) {
                line[k] = new double[] {coords.getJSONArray(k).getDouble(0), coords.getJSONArray(k).getDouble(1)};
            }
            return line;
        }
        throw new AssertionError("Skeleton Gorge is not in route-lines.geojson");
    }

    /**
     * Walks up with a fix every `step` metres, moved by GPS noise, checking done never falls; returns
     * the worst distance between where a fix was put and where it was walked.
     */
    private static double climb(double[][] line, double step, double from, double noise) {
        AlertPlanner p = new AlertPlanner(line, true, List.of(), SETTINGS);
        double total = total(line);
        double worst = 0;
        int i = 0;
        for (double m = from; m < total - 60; m += step, i++) {
            Double before = p.state().joinedAt() == null ? null : p.doneM();
            double[] pt = along(line, m);
            double north = noise * Math.sin(i * 1.3);
            double east = noise * Math.cos(i * 2.1);
            p.onFix(pt[0] + east / (M_PER_DEG * Math.cos(pt[1] * Math.PI / 180)), pt[1] + north / M_PER_DEG, 10, 0);
            if (before == null) continue;
            assertTrue("done fell at " + m + " m (step " + step + ")", p.doneM() >= before);
            worst = Math.max(worst, Math.abs(p.alongM() - m));
        }
        return worst;
    }

    @Test
    public void aZigzagFixIsPutOnTheSwitchbackItIsOnHoweverFarApartTheFixes() throws IOException, JSONException {
        double[][] line = gorge();
        for (double step : new double[] {20, 40, 60, 100, 150}) {
            for (double from : new double[] {0, 7, 13}) {
                double worst = climb(line, step, from, 0);
                assertTrue("fixes every " + step + " m from " + from + " m: " + worst, worst < 5);
            }
        }
    }

    @Test
    public void aZigzagNeverCountsBackForGpsWanderBetweenSwitchbacks() throws IOException, JSONException {
        double[][] line = gorge();
        for (double step : new double[] {10, 30, 60}) {
            double worst = climb(line, step, 0, 8);
            assertTrue("fixes every " + step + " m: " + worst, worst < 20);
        }
    }
}
