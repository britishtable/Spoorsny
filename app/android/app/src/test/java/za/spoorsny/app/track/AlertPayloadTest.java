package za.spoorsny.app.track;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class AlertPayloadTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static final String SETTINGS = "\"settings\":{\"noticeNearM\":50,\"noticeFarM\":400,\"spacingM\":300,"
            + "\"offRouteM\":40,\"backOnM\":25,\"turnEndM\":50,\"turnFallM\":150}";

    private static String payload(String line, String items) {
        return "{\"hikeId\":\"lions-head\",\"line\":" + line + ",\"outAndBack\":true,\"items\":" + items + "," + SETTINGS + "}";
    }

    private static final String LINE = "[[18.3891,-33.9356],[18.3902,-33.9368],[18.3915,-33.9372]]";
    private static final String ITEMS = "[{\"id\":\"w1\",\"name\":\"Wally's Cave\",\"alongM\":120.5,\"side\":\"left\",\"rank\":2},"
            + "{\"id\":\"v1\",\"name\":\"Viewpoint\",\"alongM\":240,\"side\":\"right\",\"rank\":1}]";

    @Test
    public void parsesThePayloadIntoPlannerInput() {
        AlertPayload p = AlertPayload.parse(payload(LINE, ITEMS));
        assertEquals("lions-head", p.hikeId());
        assertEquals(3, p.line().length);
        assertArrayEquals(new double[] {18.3891, -33.9356}, p.line()[0], 0);
        assertArrayEquals(new double[] {18.3915, -33.9372}, p.line()[2], 0);
        assertTrue(p.outAndBack());
        assertEquals(List.of(
                new AlertPlanner.Item("w1", "Wally's Cave", 120.5, "left", 2),
                new AlertPlanner.Item("v1", "Viewpoint", 240, "right", 1)), p.items());
        assertEquals(new AlertPlanner.Settings(50, 400, 300, 40, 25, 50, 150), p.settings());
        // And the planner it builds runs.
        AlertPlanner planner = p.planner(null);
        // At the start the viewpoint (the better rank) is in notice range and holds back the cave.
        List<AlertPlanner.Alert> alerts = planner.onFix(18.3891, -33.9356, 5, 1000);
        assertEquals(1, alerts.size());
        assertEquals("close", alerts.get(0).kind());
        assertTrue(alerts.get(0).text(), alerts.get(0).text().startsWith("Viewpoint, "));
        assertEquals(Double.valueOf(0), planner.state().joinedAt());
    }

    @Test
    public void takesAnEmptyListOfItems() {
        assertEquals(List.of(), AlertPayload.parse(payload(LINE, "[]")).items());
    }

    @Test
    public void refusesALineOfFewerThanTwoPoints() {
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(payload("[[18.3891,-33.9356]]", ITEMS)));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(payload("[]", ITEMS)));
    }

    @Test
    public void refusesWhatIsNotAPayload() {
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse("not json"));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse("{}"));
        // No hikeId.
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(payload(LINE, ITEMS).replace("\"hikeId\":\"lions-head\",", "")));
        // A point that is not [lon, lat] numbers.
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(payload("[[18.3891],[18.39,-33.93]]", ITEMS)));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(payload("[[\"x\",-33.9],[18.39,-33.93]]", ITEMS)));
        // An item on neither side, or with no rank.
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(payload(LINE, ITEMS.replace("\"left\"", "\"ahead\""))));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(payload(LINE, ITEMS.replace(",\"rank\":2", ""))));
        // A setting missing.
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(payload(LINE, ITEMS).replace(",\"turnFallM\":150", "")));
    }

    @Test
    public void roundTripsThroughTheStoredFileWithThePlannerState() throws Exception {
        AlertPayload p = AlertPayload.parse(payload(LINE, ITEMS));
        AlertPlanner.State state = new AlertPlanner.State(List.of("v1", "w1"), 412.25, true, 380.5, 455.0, 12.0,
                "back", 2, 160.0, 371.75, 2);
        File file = new File(tmp.newFolder(), "alerts.json");
        AlertPayload.save(file, p, state);
        AlertPayload.Stored got = AlertPayload.load(file);
        assertEquals(p, got.payload());
        assertEquals(state, got.state());

        // The nullable parts of a planner that has not joined the line yet.
        AlertPlanner.State fresh = p.planner(null).state();
        assertNull(fresh.along());
        AlertPayload.save(file, p, fresh);
        assertEquals(fresh, AlertPayload.load(file).state());

        // And with no state at all: the payload was set but nothing has happened yet.
        AlertPayload.save(file, p, null);
        got = AlertPayload.load(file);
        assertEquals(p, got.payload());
        assertNull(got.state());
    }

    @Test
    public void keepsALoopsWayRoundThroughTheStoredFile() throws Exception {
        AlertPayload p = AlertPayload.parse(payload(LINE, ITEMS).replace("\"outAndBack\":true", "\"outAndBack\":false,\"loop\":true"));
        assertTrue(p.loop());
        assertFalse(AlertPayload.parse(payload(LINE, ITEMS)).loop());
        AlertPlanner.State state = new AlertPlanner.State(List.of(), null, false, 30.0, 30.0, 10.0, "out", 0, 0, 30.0, 0,
                null, true, null);
        AlertPlanner.State settling = new AlertPlanner.State(List.of(), null, false, 10.0, 10.0, 10.0, "out", 0, 0, 22.0, 0,
                -12.0, false, null);
        File file = new File(tmp.newFolder(), "alerts.json");
        for (AlertPlanner.State st : List.of(state, settling)) {
            AlertPayload.save(file, p, st);
            AlertPayload.Stored got = AlertPayload.load(file);
            assertEquals(p, got.payload());
            assertEquals(st, got.state());
        }
        AlertPayload seeded = AlertPayload.parse(seeded(SEED.replace("\"lastNoticeAtWalkedM\":120", "\"lastNoticeAtWalkedM\":120,\"backM\":140")));
        assertEquals(Double.valueOf(140), seeded.seed().backM());
        assertEquals(Double.valueOf(140), seeded.planner(null).state().backM());
        assertEquals(seeded, AlertPayload.parse(seeded.toJson().toString()));
    }

    @Test
    public void aRestoredPlannerCarriesOnFromItsState() throws Exception {
        AlertPayload p = AlertPayload.parse(payload(LINE, ITEMS));
        AlertPlanner first = p.planner(null);
        first.onFix(18.3891, -33.9356, 5, 1000);
        first.onFix(18.3896, -33.9362, 5, 2000);
        File file = new File(tmp.newFolder(), "alerts.json");
        AlertPayload.save(file, p, first.state());
        AlertPayload.Stored got = AlertPayload.load(file);
        assertEquals(first.state(), got.payload().planner(got.state()).state());
    }

    private static final String SEED = "\"seed\":{\"phase\":\"back\",\"alongM\":150,\"furthestM\":290,"
            + "\"joinedAtM\":0,\"off\":false,\"shownIds\":[\"v1\"],\"lastNoticeAtWalkedM\":120}";

    private static String seeded(String seed) {
        return payload(LINE, ITEMS).replace(SETTINGS, SETTINGS + "," + seed);
    }

    @Test
    public void parsesTheSeedIntoTheStartingState() throws Exception {
        AlertPayload p = AlertPayload.parse(seeded(SEED));
        assertEquals(new AlertPlanner.Seed("back", 150, 290, 0, false, List.of("v1"), 120.0), p.seed());
        AlertPlanner.State st = p.planner(null).state();
        assertEquals("back", st.phase());
        assertEquals(Double.valueOf(150), st.along());
        assertEquals(Double.valueOf(150), st.locatedAlong());
        assertEquals(290, st.furthest(), 0);
        assertEquals(Double.valueOf(0), st.joinedAt());
        assertEquals(List.of("v1"), st.shownIds());
        assertEquals(Double.valueOf(120), st.lastAlertWalkedM());
        assertEquals(0, st.fallCount());
        assertEquals(140, st.lastFall(), 0);
        // A state of its own wins over the seed.
        AlertPlanner.State own = AlertPayload.parse(payload(LINE, ITEMS)).planner(null).state();
        assertEquals(own, p.planner(own).state());
        // No seed, or a null one, is none.
        assertNull(AlertPayload.parse(payload(LINE, ITEMS)).seed());
        assertNull(AlertPayload.parse(seeded("\"seed\":null")).seed());
        // And it goes through the stored file.
        File file = new File(tmp.newFolder(), "alerts.json");
        AlertPayload.save(file, p, null);
        assertEquals(p, AlertPayload.load(file).payload());
    }

    @Test
    public void refusesABadSeed() {
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(seeded(SEED.replace("\"back\"", "\"to-start\""))));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(seeded(SEED.replace("\"back\"", "\"free\""))));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(seeded(SEED.replace("\"alongM\":150,", ""))));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(seeded(SEED.replace("150", "-150"))));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(seeded(SEED.replace("[\"v1\"]", "\"v1\""))));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(seeded(SEED.replace(",\"off\":false", ""))));
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.parse(seeded("\"seed\":\"back\"")));
    }

    @Test
    public void aStoredStateFromBeforeOffFixesReadsOffAsAlreadySaid() throws Exception {
        File file = new File(tmp.newFolder(), "alerts.json");
        AlertPayload p = AlertPayload.parse(payload(LINE, ITEMS));
        AlertPlanner.State st = new AlertPlanner.State(List.of(), null, true, 10.0, 10.0, 0.0, "out", 0, 0, 10.0, 2);
        AlertPayload.save(file, p, st);
        org.json.JSONObject json = new org.json.JSONObject(
                new String(java.nio.file.Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        json.getJSONObject("state").remove("offFixes");
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(json.toString().getBytes(StandardCharsets.UTF_8));
        }
        assertEquals(st, AlertPayload.load(file).state());
    }

    @Test
    public void aMissingFileIsNothingStored() throws Exception {
        assertNull(AlertPayload.load(new File(tmp.newFolder(), "alerts.json")));
    }

    @Test
    public void aCorruptFileIsRefused() throws Exception {
        File file = new File(tmp.newFolder(), "alerts.json");
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write("{\"payload\":{\"hikeId\":".getBytes(StandardCharsets.UTF_8));
        }
        assertThrows(IllegalArgumentException.class, () -> AlertPayload.load(file));
    }

    @Test
    public void savingReplacesTheLastFile() throws Exception {
        File file = new File(tmp.newFolder(), "alerts.json");
        AlertPayload.save(file, AlertPayload.parse(payload(LINE, ITEMS)), null);
        AlertPayload other = AlertPayload.parse(payload(LINE, "[]").replace("lions-head", "skeleton-gorge"));
        AlertPayload.save(file, other, null);
        assertEquals("skeleton-gorge", AlertPayload.load(file).payload().hikeId());
        assertFalse(new File(file.getParentFile(), "alerts.json.tmp").exists());
    }
}
