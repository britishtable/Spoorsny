package za.spoorsny.app.track;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * The alerts for a phone in the pocket: a landmark close ahead, and leaving the route. The same
 * rules as hiking mode on the page, so the pocket says what the screen would show: position on the
 * line from locateOnLine (src/lib/map/profile.ts), off route from routeStatus
 * (src/lib/position/route-status.ts), the way out and back from stepProgress
 * (src/lib/hike/progress.ts), and the close notice from closeItem (src/lib/hike/ahead.ts).
 * Pure: all that carries from one fix to the next is in {@link State}.
 */
public final class AlertPlanner {
    /** `side` is as the line is drawn, "left" or "right"; `rank` is lower for better. */
    public record Item(String id, String name, double alongM, String side, int rank) {
        public Item {
            if (!"left".equals(side) && !"right".equals(side)) {
                throw new IllegalArgumentException("side must be left or right, not " + side);
            }
        }
    }

    public record Settings(
            double noticeNearM,
            double noticeFarM,
            double spacingM,
            double offRouteM,
            double backOnM,
            double turnEndM,
            double turnFallM) {}

    /** `kind` is "close" or "off". */
    public record Alert(String kind, String text) {}

    /**
     * What carries between fixes. `along` is held at the last fix on the line; `locatedAlong` is
     * where the last fix located, on or off, which the next one is continuous with; `offFixes` is
     * how many good fixes in a row have been off route, up to {@link #OFF_FIXES}.
     */
    public record State(
            List<String> shownIds,
            Double lastAlertWalkedM,
            boolean off,
            Double along,
            double furthest,
            Double joinedAt,
            String phase,
            int fallCount,
            double lastFall,
            Double locatedAlong,
            int offFixes) {}

    /**
     * Where the page's hiking mode already is when the alerts are turned on mid-hike, so the
     * planner starts from there and not afresh: which way it is going, where on the line, and
     * what has been shown. From the page's HikeProgress and NoticeState; only once joined, on
     * 'out' or 'back'.
     */
    public record Seed(
            String phase,
            double alongM,
            double furthestM,
            double joinedAtM,
            boolean off,
            List<String> shownIds,
            Double lastNoticeAtWalkedM) {
        public Seed {
            if (!"out".equals(phase) && !"back".equals(phase)) {
                throw new IllegalArgumentException("seed phase must be out or back, not " + phase);
            }
            for (double v : new double[] {alongM, furthestM, joinedAtM}) {
                if (!Double.isFinite(v) || v < 0) throw new IllegalArgumentException("seed distance is " + v);
            }
            if (lastNoticeAtWalkedM != null && !Double.isFinite(lastNoticeAtWalkedM)) {
                throw new IllegalArgumentException("seed lastNoticeAtWalkedM is " + lastNoticeAtWalkedM);
            }
            for (String id : shownIds) if (id == null) throw new IllegalArgumentException("seed shown id is null");
            shownIds = Collections.unmodifiableList(new ArrayList<>(shownIds));
        }

        /**
         * The planner state it stands for. What the page does not keep is taken as plainly as it
         * can be: the last fix located where the hiker is held, no fall under way, and an off
         * route already said (the screen shows it), so the pocket does not buzz for it again.
         */
        public State toState() {
            return new State(shownIds, lastNoticeAtWalkedM, off, alongM, Math.max(furthestM, alongM), joinedAtM, phase,
                    0, Math.max(0, furthestM - alongM), alongM, off ? OFF_FIXES : 0);
        }
    }

    public static final double ROUGH_FIX_M = 100;
    /** Good fixes in a row off route before it is said: one stray fix is GPS wander, not a wrong turn. */
    public static final int OFF_FIXES = 2;
    private static final double HYSTERESIS_M = 10;
    /** GPS wander: a fix less than this short of the furthest point is not a fall. */
    private static final double JITTER_M = 30;
    private static final int TURN_FALL_FIXES = 3;
    private static final double CONTINUITY_SLACK_M = 25;
    private static final double BACKWARD_COST = 3;
    private static final double EARTH_RADIUS_M = 6371008.8;

    private final double[][] line;
    private final double[] cumulative;
    private final boolean outAndBack;
    private final List<Item> items;
    private final Settings s;

    private Set<String> shownIds = new LinkedHashSet<>();
    private Double lastAlertWalkedM = null;
    private boolean off = false;
    private Double along = null;
    private double furthest = 0;
    private Double joinedAt = null;
    private boolean back = false;
    private int fallCount = 0;
    private double lastFall = 0;
    private Double locatedAlong = null;
    private int offFixes = 0;

    public AlertPlanner(double[][] line, boolean outAndBack, List<Item> items, Settings s) {
        this.line = line;
        this.outAndBack = outAndBack;
        this.items = new ArrayList<>(items);
        this.items.sort((a, b) -> Double.compare(a.alongM(), b.alongM()));
        this.s = s;
        this.cumulative = new double[line.length];
        for (int i = 1; i < line.length; i++) {
            cumulative[i] = cumulative[i - 1] + metres(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]);
        }
    }

    public State state() {
        return new State(
                Collections.unmodifiableList(new ArrayList<>(shownIds)),
                lastAlertWalkedM,
                off,
                along,
                furthest,
                joinedAt,
                back ? "back" : "out",
                fallCount,
                lastFall,
                locatedAlong,
                offFixes);
    }

    public void restore(State st) {
        shownIds = new LinkedHashSet<>(st.shownIds());
        lastAlertWalkedM = st.lastAlertWalkedM();
        off = st.off();
        along = st.along();
        furthest = st.furthest();
        joinedAt = st.joinedAt();
        back = "back".equals(st.phase());
        fallCount = st.fallCount();
        lastFall = st.lastFall();
        locatedAlong = st.locatedAlong();
        offFixes = st.offFixes();
    }

    /** Whether the hiker is off route just now (the on-screen rule, not whether it was said yet). */
    public boolean isOff() {
        return off;
    }

    /** Feeds one fix; returns the alerts to raise now (at most one). `at` is the fix's time. */
    public List<Alert> onFix(double lon, double lat, double accuracyM, long at) {
        if (!(accuracyM <= ROUGH_FIX_M) || !Double.isFinite(lon) || !Double.isFinite(lat) || line.length < 2) {
            return List.of();
        }
        boolean joined = joinedAt != null;
        double[] loc = locate(lon, lat, joined ? locatedAlong : null);
        double locAlong = loc[0];
        double offM = loc[1];

        if (!joined) {
            // Joining takes a fix within the flat offRouteM, whatever its accuracy, as progress.ts does.
            if (offM > s.offRouteM()) return List.of();
            joinedAt = locAlong;
        }
        locatedAlong = locAlong;

        boolean wasOff = off;
        off = joined && (wasOff
                ? !(offM < Math.max(s.backOnM(), accuracyM - HYSTERESIS_M))
                : offM > Math.max(s.offRouteM(), accuracyM));
        if (off) {
            // Along and furthest are held, and an off-route fix says nothing about falling back.
            // Said once, on the second good fix in a row off route, with that fix's distance.
            if (offFixes >= OFF_FIXES) return List.of();
            offFixes++;
            return offFixes < OFF_FIXES ? List.of() : List.of(new Alert("off", "Off route by " + distance(offM)));
        }
        offFixes = 0;

        double total = cumulative[cumulative.length - 1];
        along = locAlong;
        furthest = Math.max(joined ? furthest : 0, locAlong);
        if (outAndBack && !back) {
            double fall = furthest - locAlong;
            double prevFall = fallCount > 0 ? lastFall : 0;
            fallCount = fall <= JITTER_M ? 0 : fall > prevFall ? fallCount + 1 : 1;
            lastFall = fall;
            boolean steady = fallCount >= TURN_FALL_FIXES && fall >= s.turnFallM() && prevFall >= s.turnFallM() / 2;
            if (total - locAlong <= s.turnEndM() || steady) back = true;
        } else {
            fallCount = 0;
        }

        Alert close = close();
        return close == null ? List.of() : List.of(close);
    }

    /** Walked along the plan, both legs on an out-and-back (W3's doneM). */
    private double walked() {
        return back ? (furthest - joinedAt) + (furthest - along) : Math.max(0, along - joinedAt);
    }

    private Alert close() {
        double walked = walked();
        if (lastAlertWalkedM != null && walked - lastAlertWalkedM < s.spacingM()) return null;
        // Every unshown item still in front, nearest first, with how far in front.
        List<Item> front = new ArrayList<>();
        List<Double> inM = new ArrayList<>();
        if (!back) {
            for (Item i : items) {
                if (i.alongM() > along && !shownIds.contains(i.id())) {
                    front.add(i);
                    inM.add(i.alongM() - along);
                }
            }
        } else {
            for (int k = items.size() - 1; k >= 0; k--) {
                Item i = items.get(k);
                if (i.alongM() < along && !shownIds.contains(i.id())) {
                    front.add(i);
                    inM.add(along - i.alongM());
                }
            }
        }
        int best = -1;
        for (int c = 0; c < front.size(); c++) {
            double d = inM.get(c);
            if (d < s.noticeNearM() || d > s.noticeFarM()) continue;
            // Held back when something better would fall in the same stretch.
            boolean better = false;
            for (int o = 0; o < front.size(); o++) {
                if (front.get(o).rank() < front.get(c).rank() && inM.get(o) < d + s.spacingM()) {
                    better = true;
                    break;
                }
            }
            if (better) continue;
            if (best == -1 || front.get(c).rank() < front.get(best).rank()) best = c;
        }
        if (best == -1) return null;
        Item item = front.get(best);
        String side = back ? ("left".equals(item.side()) ? "right" : "left") : item.side();
        shownIds.add(item.id());
        lastAlertWalkedM = walked;
        long rounded = Math.round(inM.get(best) / 10) * 10;
        return new Alert("close", item.name() + ", " + rounded + " m ahead, on your " + side);
    }

    /**
     * locateOnLine: one candidate per pass of the line (a local minimum of distance off it, no
     * more than 25 m farther than the nearest); with a previous position the cheapest wins, going
     * back costing three times going on, else the smallest along. Returns {alongM, offM}.
     */
    private double[] locate(double lon, double lat, Double prevAlong) {
        int n = line.length - 1;
        double[] alongs = new double[n];
        double[] offs = new double[n];
        double mPerLat = 111_320;
        double mPerLon = 111_320 * Math.cos(lat * Math.PI / 180);
        double bestOff = Double.POSITIVE_INFINITY;
        for (int i = 0; i < n; i++) {
            double ax = (line[i][0] - lon) * mPerLon, ay = (line[i][1] - lat) * mPerLat;
            double bx = (line[i + 1][0] - lon) * mPerLon, by = (line[i + 1][1] - lat) * mPerLat;
            double dx = bx - ax, dy = by - ay;
            double len2 = dx * dx + dy * dy;
            double t = len2 == 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
            double px = line[i][0] + t * (line[i + 1][0] - line[i][0]);
            double py = line[i][1] + t * (line[i + 1][1] - line[i][1]);
            alongs[i] = t == 1 ? cumulative[i + 1] : cumulative[i] + t * (cumulative[i + 1] - cumulative[i]);
            offs[i] = metres(lon, lat, px, py);
            if (offs[i] < bestOff) bestOff = offs[i];
        }
        int chosen = -1;
        for (int i = 0; i < n; i++) {
            if (offs[i] > bestOff + CONTINUITY_SLACK_M) continue;
            if (i > 0 && offs[i] > offs[i - 1]) continue;
            if (i < n - 1 && offs[i] >= offs[i + 1]) continue;
            if (chosen == -1 || cost(alongs[i], prevAlong) < cost(alongs[chosen], prevAlong)) chosen = i;
        }
        return new double[] {alongs[chosen], offs[chosen]};
    }

    private static double cost(double alongM, Double prevAlong) {
        if (prevAlong == null) return alongM;
        return alongM >= prevAlong ? alongM - prevAlong : BACKWARD_COST * (prevAlong - alongM);
    }

    /** formatDistance: "640 m" under a kilometre, "1.2 km" from there up. */
    static String distance(double m) {
        m = Math.max(0, m);
        long rounded = Math.round(m);
        return rounded < 1000 ? rounded + " m" : String.format(Locale.ROOT, "%.1f km", m / 1000);
    }

    private static double metres(double lon1, double lat1, double lon2, double lat2) {
        double rad = Math.PI / 180;
        double dLat = (lat2 - lat1) * rad;
        double dLon = (lon2 - lon1) * rad;
        double h = Math.pow(Math.sin(dLat / 2), 2)
                + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.pow(Math.sin(dLon / 2), 2);
        return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
    }
}
