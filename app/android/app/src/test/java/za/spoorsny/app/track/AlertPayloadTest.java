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
                "back", 2, 160.0, 371.75);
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
