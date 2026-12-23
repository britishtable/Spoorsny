package za.spoorsny.app.track;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the page sends for the pocket alerts of one hike (setAlerts), and the service's own copy
 * of it on the phone's storage with the planner's state, so a service restarted mid-walk carries
 * on alerting where it was. Pure: JSON in and out, and a file.
 *
 * <pre>
 * { hikeId: string, line: [lon, lat][], outAndBack: boolean, loop?: boolean,
 *   items: { id, name, alongM, side: 'left'|'right', rank: int }[],
 *   settings: { noticeNearM, noticeFarM, spacingM, offRouteM, backOnM, turnEndM, turnFallM },
 *   seed?: { phase: 'out'|'back', alongM, furthestM, joinedAtM, off: boolean, shownIds: string[],
 *            lastNoticeAtWalkedM: number|null, netM?: number|null, backM?: number|null } }
 * </pre>
 *
 * The seed is where the page's hiking mode already is, for alerts turned on mid-hike: the service
 * starts the planner from it only when it holds no state of its own for this hike.
 *
 * The stored file is { payload: that, state: planner state or null }.
 */
public final class AlertPayload {
    /** The stored file: the payload, and the planner's state when there was one to keep. */
    public record Stored(AlertPayload payload, AlertPlanner.State state) {}

    private final String hikeId;
    private final double[][] line;
    private final boolean outAndBack;
    private final boolean loop;
    private final List<AlertPlanner.Item> items;
    private final AlertPlanner.Settings settings;
    private final AlertPlanner.Seed seed;

    public AlertPayload(String hikeId, double[][] line, boolean outAndBack, List<AlertPlanner.Item> items,
            AlertPlanner.Settings settings) {
        this(hikeId, line, outAndBack, items, settings, null);
    }

    public AlertPayload(String hikeId, double[][] line, boolean outAndBack, List<AlertPlanner.Item> items,
            AlertPlanner.Settings settings, AlertPlanner.Seed seed) {
        this(hikeId, line, outAndBack, false, items, settings, seed);
    }

    /** `loop` is the page's plan.shape === 'loop'. */
    public AlertPayload(String hikeId, double[][] line, boolean outAndBack, boolean loop, List<AlertPlanner.Item> items,
            AlertPlanner.Settings settings, AlertPlanner.Seed seed) {
        this.loop = loop;
        this.seed = seed;
        this.hikeId = hikeId;
        this.line = line;
        this.outAndBack = outAndBack;
        this.items = Collections.unmodifiableList(new ArrayList<>(items));
        this.settings = settings;
    }

    public String hikeId() {
        return hikeId;
    }

    public double[][] line() {
        return line;
    }

    public boolean outAndBack() {
        return outAndBack;
    }

    public boolean loop() {
        return loop;
    }

    public List<AlertPlanner.Item> items() {
        return items;
    }

    public AlertPlanner.Settings settings() {
        return settings;
    }

    /** Where the page already was, or null. */
    public AlertPlanner.Seed seed() {
        return seed;
    }

    /**
     * A planner for this hike, carrying on from `state` when there is one, else from the page's
     * seed when there is one, else from the start.
     */
    public AlertPlanner planner(AlertPlanner.State state) {
        AlertPlanner p = new AlertPlanner(line, outAndBack, loop, items, settings);
        if (state != null) p.restore(state);
        else if (seed != null) p.restore(seed.toState());
        return p;
    }

    /**
     * The planner state of `old` that `next`, for the same hike, carries on from, or null when
     * the next should start from its own seed. The page sends a loop it has found walked against
     * its drawing turned round, while the planner may have turned its own line round already (or
     * not yet): the state is then kept with which way round it is follows `next`'s line.
     */
    public static AlertPlanner.State carried(AlertPayload old, AlertPlanner.State state, AlertPayload next) {
        if (old == null || state == null || !old.hikeId.equals(next.hikeId)) return null;
        if (Arrays.deepEquals(old.line, next.line)) return state;
        double[][] turned = new double[old.line.length][];
        for (int i = 0; i < turned.length; i++) turned[i] = old.line[turned.length - 1 - i];
        if (!Arrays.deepEquals(turned, next.line)) return null;
        return new AlertPlanner.State(state.shownIds(), state.lastAlertWalkedM(), state.off(), state.along(),
                state.furthest(), state.joinedAt(), state.phase(), state.fallCount(), state.lastFall(),
                state.locatedAlong(), state.offFixes(), state.netM(), !state.reversed(), state.backM());
    }

    /** @throws IllegalArgumentException when the JSON is not a payload */
    public static AlertPayload parse(String json) {
        try {
            return fromJson(new JSONObject(json));
        } catch (JSONException e) {
            throw new IllegalArgumentException(e.getMessage(), e);
        }
    }

    private static AlertPayload fromJson(JSONObject o) throws JSONException {
        String hikeId = o.getString("hikeId");
        if (hikeId.isEmpty()) throw new IllegalArgumentException("hikeId is empty");
        JSONArray points = o.getJSONArray("line");
        if (points.length() < 2) throw new IllegalArgumentException("the line needs two points or more, not " + points.length());
        double[][] line = new double[points.length()][];
        for (int i = 0; i < points.length(); i++) {
            JSONArray pt = points.getJSONArray(i);
            if (pt.length() != 2) throw new IllegalArgumentException("line point " + i + " is not [lon, lat]");
            line[i] = new double[] {finite(pt.getDouble(0), "line point " + i), finite(pt.getDouble(1), "line point " + i)};
        }
        JSONArray list = o.getJSONArray("items");
        List<AlertPlanner.Item> items = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject it = list.getJSONObject(i);
            items.add(new AlertPlanner.Item(it.getString("id"), it.getString("name"),
                    finite(it.getDouble("alongM"), "alongM"), it.getString("side"), it.getInt("rank")));
        }
        JSONObject s = o.getJSONObject("settings");
        AlertPlanner.Settings settings = new AlertPlanner.Settings(
                setting(s, "noticeNearM"), setting(s, "noticeFarM"), setting(s, "spacingM"),
                setting(s, "offRouteM"), setting(s, "backOnM"), setting(s, "turnEndM"), setting(s, "turnFallM"));
        AlertPlanner.Seed seed = o.has("seed") && !o.isNull("seed") ? seedFrom(o.getJSONObject("seed")) : null;
        return new AlertPayload(hikeId, line, o.getBoolean("outAndBack"), o.optBoolean("loop", false), items, settings, seed);
    }

    private static AlertPlanner.Seed seedFrom(JSONObject o) throws JSONException {
        JSONArray ids = o.getJSONArray("shownIds");
        List<String> shown = new ArrayList<>();
        for (int i = 0; i < ids.length(); i++) shown.add(ids.getString(i));
        Double last = o.isNull("lastNoticeAtWalkedM") ? null : finite(o.getDouble("lastNoticeAtWalkedM"), "lastNoticeAtWalkedM");
        return new AlertPlanner.Seed(o.getString("phase"), finite(o.getDouble("alongM"), "alongM"),
                finite(o.getDouble("furthestM"), "furthestM"), finite(o.getDouble("joinedAtM"), "joinedAtM"),
                o.getBoolean("off"), shown, last, optional(o, "netM"), optional(o, "backM"));
    }

    /** A number that may be missing or null. */
    private static Double optional(JSONObject o, String key) throws JSONException {
        return !o.has(key) || o.isNull(key) ? null : finite(o.getDouble(key), key);
    }

    private static double setting(JSONObject s, String key) throws JSONException {
        return finite(s.getDouble(key), key);
    }

    private static double finite(double v, String what) {
        if (Double.isNaN(v) || Double.isInfinite(v)) throw new IllegalArgumentException(what + " is not a number");
        return v;
    }

    /** The payload as setAlerts takes it. */
    public JSONObject toJson() throws JSONException {
        JSONArray points = new JSONArray();
        for (double[] p : line) points.put(new JSONArray().put(p[0]).put(p[1]));
        JSONArray list = new JSONArray();
        for (AlertPlanner.Item i : items) {
            list.put(new JSONObject().put("id", i.id()).put("name", i.name()).put("alongM", i.alongM())
                    .put("side", i.side()).put("rank", i.rank()));
        }
        AlertPlanner.Settings s = settings;
        JSONObject out = new JSONObject();
        if (seed != null) {
            out.put("seed", new JSONObject()
                    .put("phase", seed.phase()).put("alongM", seed.alongM()).put("furthestM", seed.furthestM())
                    .put("joinedAtM", seed.joinedAtM()).put("off", seed.off())
                    .put("shownIds", new JSONArray(seed.shownIds()))
                    .put("lastNoticeAtWalkedM", orNull(seed.lastNoticeAtWalkedM()))
                    .put("netM", orNull(seed.netM()))
                    .put("backM", orNull(seed.backM())));
        }
        return out
                .put("hikeId", hikeId)
                .put("line", points)
                .put("outAndBack", outAndBack)
                .put("loop", loop)
                .put("items", list)
                .put("settings", new JSONObject()
                        .put("noticeNearM", s.noticeNearM()).put("noticeFarM", s.noticeFarM())
                        .put("spacingM", s.spacingM()).put("offRouteM", s.offRouteM()).put("backOnM", s.backOnM())
                        .put("turnEndM", s.turnEndM()).put("turnFallM", s.turnFallM()));
    }

    private static JSONObject stateJson(AlertPlanner.State st) throws JSONException {
        return new JSONObject()
                .put("shownIds", new JSONArray(st.shownIds()))
                .put("lastAlertWalkedM", orNull(st.lastAlertWalkedM()))
                .put("off", st.off())
                .put("along", orNull(st.along()))
                .put("furthest", st.furthest())
                .put("joinedAt", orNull(st.joinedAt()))
                .put("phase", st.phase())
                .put("fallCount", st.fallCount())
                .put("lastFall", st.lastFall())
                .put("locatedAlong", orNull(st.locatedAlong()))
                .put("offFixes", st.offFixes())
                .put("netM", orNull(st.netM()))
                .put("reversed", st.reversed())
                .put("backM", orNull(st.backM()));
    }

    private static AlertPlanner.State stateFrom(JSONObject o) throws JSONException {
        JSONArray ids = o.getJSONArray("shownIds");
        List<String> shown = new ArrayList<>();
        for (int i = 0; i < ids.length(); i++) shown.add(ids.getString(i));
        String phase = o.getString("phase");
        if (!"out".equals(phase) && !"back".equals(phase)) throw new IllegalArgumentException("phase is " + phase);
        boolean off = o.getBoolean("off");
        // A file from before offFixes was kept: off then meant the alert was said.
        int offFixes = o.optInt("offFixes", off ? AlertPlanner.OFF_FIXES : 0);
        return new AlertPlanner.State(Collections.unmodifiableList(shown), nullable(o, "lastAlertWalkedM"),
                off, nullable(o, "along"), o.getDouble("furthest"), nullable(o, "joinedAt"), phase,
                o.getInt("fallCount"), o.getDouble("lastFall"), nullable(o, "locatedAlong"), offFixes,
                optional(o, "netM"), o.optBoolean("reversed", false), optional(o, "backM"));
    }

    private static Object orNull(Double v) {
        return v == null ? JSONObject.NULL : v;
    }

    private static Double nullable(JSONObject o, String key) throws JSONException {
        return o.isNull(key) ? null : o.getDouble(key);
    }

    /** Writes the stored file whole, so a process killed mid-write leaves the last one. */
    public static void save(File file, AlertPayload payload, AlertPlanner.State state) throws IOException {
        byte[] bytes;
        try {
            bytes = new JSONObject()
                    .put("payload", payload.toJson())
                    .put("state", state == null ? JSONObject.NULL : stateJson(state))
                    .toString()
                    .getBytes(StandardCharsets.UTF_8);
        } catch (JSONException e) {
            throw new IOException("The alerts could not be written: " + e.getMessage(), e);
        }
        File dir = file.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IOException("Cannot make " + dir);
        File tmp = new File(dir, file.getName() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp, false)) {
            out.write(bytes);
            out.getFD().sync();
        }
        // On the phone a rename replaces the old file at once; elsewhere it may first need it gone.
        if (!tmp.renameTo(file) && !(file.delete() && tmp.renameTo(file))) {
            tmp.delete();
            throw new IOException("Cannot replace " + file);
        }
    }

    /**
     * The stored file, or null when there is none.
     *
     * @throws IllegalArgumentException when it is there but cannot be read as alerts
     */
    public static Stored load(File file) throws IOException {
        byte[] bytes;
        try (FileInputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int n; (n = in.read(buffer)) > 0; ) all.write(buffer, 0, n);
            bytes = all.toByteArray();
        } catch (FileNotFoundException e) {
            return null;
        }
        try {
            JSONObject o = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            AlertPayload payload = fromJson(o.getJSONObject("payload"));
            AlertPlanner.State state = o.isNull("state") ? null : stateFrom(o.getJSONObject("state"));
            return new Stored(payload, state);
        } catch (JSONException e) {
            throw new IllegalArgumentException(e.getMessage(), e);
        }
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof AlertPayload)) return false;
        AlertPayload p = (AlertPayload) other;
        return hikeId.equals(p.hikeId) && Arrays.deepEquals(line, p.line) && outAndBack == p.outAndBack && loop == p.loop
                && items.equals(p.items) && settings.equals(p.settings) && Objects.equals(seed, p.seed);
    }

    @Override
    public int hashCode() {
        return Objects.hash(hikeId, Arrays.deepHashCode(line), outAndBack, loop, items, settings, seed);
    }

    @Override
    public String toString() {
        return "AlertPayload{hikeId=" + hikeId + ", points=" + line.length + ", outAndBack=" + outAndBack + ", loop=" + loop
                + ", items=" + items.size() + (seed == null ? "" : ", seed=" + seed.phase()) + "}";
    }
}
