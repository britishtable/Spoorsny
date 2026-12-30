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
 *
 * As stepProgress does: a fix is put on the pass of the line cheapest to reach from where the
 * hiker was (going on, going back three times dearer, each metre off five times), so a zigzag's
 * next switchback is not read as the one below; done holds at the furthest point until the hiker
 * is HOLD_M back from it; and a loop's way round is settled from the first DIR_M walked, a loop
 * walked against its drawing then being followed along the line turned round.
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
     * how many good fixes in a row have been off route, up to {@link #OFF_FIXES}. `netM` is, on a
     * loop just joined, the metres walked round from joinedAt (negative against the drawing) until
     * the way round is settled, else null; `reversed` is whether the line is being followed turned
     * round (every distance in the state is then along it turned round); `backM` is the nearest to
     * the start reached since the turn of an out-and-back.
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
            int offFixes,
            Double netM,
            boolean reversed,
            Double backM) {
        /** A state from before loops and zigzags were followed as the page does. */
        public State(List<String> shownIds, Double lastAlertWalkedM, boolean off, Double along, double furthest,
                Double joinedAt, String phase, int fallCount, double lastFall, Double locatedAlong, int offFixes) {
            this(shownIds, lastAlertWalkedM, off, along, furthest, joinedAt, phase, fallCount, lastFall, locatedAlong,
                    offFixes, null, false, null);
        }
    }

    /**
     * Where the page's hiking mode already is when the alerts are turned on mid-hike, so the
     * planner starts from there and not afresh: which way it is going, where on the line, and
     * what has been shown. From the page's HikeProgress and NoticeState; only once joined, on
     * 'out' or 'back'. `netM` is the page's on a loop whose way round is not settled yet, else
     * null; `backM` is the page's nearest to the start since the turn, or null.
     */
    public record Seed(
            String phase,
            double alongM,
            double furthestM,
            double joinedAtM,
            boolean off,
            List<String> shownIds,
            Double lastNoticeAtWalkedM,
            Double netM,
            Double backM) {
        public Seed(String phase, double alongM, double furthestM, double joinedAtM, boolean off, List<String> shownIds,
                Double lastNoticeAtWalkedM) {
            this(phase, alongM, furthestM, joinedAtM, off, shownIds, lastNoticeAtWalkedM, null, null);
        }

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
            if (netM != null && !Double.isFinite(netM)) throw new IllegalArgumentException("seed netM is " + netM);
            if (backM != null && (!Double.isFinite(backM) || backM < 0)) {
                throw new IllegalArgumentException("seed backM is " + backM);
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
                    0, Math.max(0, furthestM - alongM), alongM, off ? OFF_FIXES : 0, netM, false,
                    "back".equals(phase) ? backM : null);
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
    /** Choosing between passes of the line, a metre off one counts as this many metres along it. */
    private static final double OFF_WEIGHT = 5;
    /** A line ending this close to its start is a loop (LOOP_CLOSE_M in src/lib/hike/shape.ts). */
    static final double LOOP_CLOSE_M = 200;
    /** A loop's way round is settled once the hiker is this far round it from where they joined. */
    static final double DIR_M = 25;
    private static final double EARTH_RADIUS_M = 6371008.8;

    private double[][] line;
    private double[] cumulative;
    private final boolean outAndBack;
    private final boolean loop;
    private List<Item> items;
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
    private Double netM = null;
    private boolean reversed = false;
    private Double backM = null;

    public AlertPlanner(double[][] line, boolean outAndBack, List<Item> items, Settings s) {
        this(line, outAndBack, false, items, s);
    }

    /** `loop` is the page's plan.shape === 'loop'; it is followed as one only if its ends are close. */
    public AlertPlanner(double[][] line, boolean outAndBack, boolean loop, List<Item> items, Settings s) {
        this.line = line;
        this.outAndBack = outAndBack;
        this.loop = loop;
        this.items = new ArrayList<>(items);
        this.items.sort((a, b) -> Double.compare(a.alongM(), b.alongM()));
        this.s = s;
        this.cumulative = cumulative(line);
    }

    private static double[] cumulative(double[][] line) {
        double[] out = new double[line.length];
        for (int i = 1; i < line.length; i++) {
            out[i] = out[i - 1] + metres(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]);
        }
        return out;
    }

    /**
     * The line, and its items, turned round (reversedPlan and aheadItems on the page): an item's
     * distance is then from the other end, and its side as the line now runs is the other one.
     */
    private void turnRound() {
        int n = line.length;
        double[][] turned = new double[n][];
        for (int i = 0; i < n; i++) turned[i] = line[n - 1 - i];
        double total = cumulative[n - 1];
        List<Item> turnedItems = new ArrayList<>();
        for (Item i : items) {
            turnedItems.add(new Item(i.id(), i.name(), Math.max(0, total - i.alongM()),
                    "left".equals(i.side()) ? "right" : "left", i.rank()));
        }
        turnedItems.sort((a, b) -> Double.compare(a.alongM(), b.alongM()));
        line = turned;
        cumulative = cumulative(turned);
        items = turnedItems;
        reversed = !reversed;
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
                offFixes,
                netM,
                reversed,
                backM);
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
        netM = st.netM();
        backM = st.backM();
        if (st.reversed() != reversed) turnRound();
    }

    /** Walked along the plan, as hiking mode's doneM; 0 before the hiker is on the line. */
    public double doneM() {
        return joinedAt == null ? 0 : walked();
    }

    /** Where the hiker is held on the line as it is being followed, or null before joining. */
    public Double alongM() {
        return along;
    }

    /** Whether the line is being followed turned round: a loop walked against its drawing. */
    public boolean isReversed() {
        return reversed;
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
        double total = cumulative[cumulative.length - 1];
        Double round = roundM(total);
        boolean settling = joined && round != null && netM != null;
        // As stepProgress: from where the hiker is held on the line (or round a loop, from where
        // they have got to either way), the cheapest pass to reach; before joining, the first.
        double fromM = settling ? joinedAt + netM : along == null ? 0 : along;
        double[] loc = !joined ? locate(lon, lat, p -> p[0])
                : settling ? locate(lon, lat, p -> Math.abs(wrap(p[0] - fromM, round)) + OFF_WEIGHT * p[1])
                : locate(lon, lat, onward(fromM, back ? -1 : 1));
        double locAlong = loc[0];
        double offM = loc[1];

        if (!joined) {
            // Joining takes a fix within the flat offRouteM, whatever its accuracy, as progress.ts does.
            if (offM > s.offRouteM()) return List.of();
            joinedAt = locAlong;
            if (round != null) {
                // Just on a loop: which way round is not known yet, so nothing is known to be ahead.
                along = locAlong;
                furthest = locAlong;
                locatedAlong = locAlong;
                netM = 0.0;
                return List.of();
            }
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

        if (settling) {
            double net = netM + wrap(locAlong - fromM, round);
            // A rough fix's jump is not walking: it settles nothing.
            if (Math.abs(net) < Math.max(DIR_M, accuracyM)) {
                netM = net;
                return List.of();
            }
            // Settled. Against the drawing, the rest of the walk is along the line turned round.
            boolean against = net < 0;
            if (against) {
                turnRound();
                locAlong = total - locAlong;
            }
            along = locAlong;
            furthest = locAlong;
            joinedAt = Math.max(0, locAlong - Math.abs(net));
            locatedAlong = locAlong;
            netM = null;
        }

        // Turned short of the far end, and now well past where: that was only a walk back for something. One
        // wild fix is not: the one before it was nearly there.
        boolean early = joined && back && total - furthest > s.turnEndM();
        boolean onAgain = early && locAlong - furthest >= JITTER_M && furthest - along <= s.turnFallM() / 2;
        if (onAgain) back = false;
        along = locAlong;
        if (!early || onAgain) furthest = Math.max(joined ? furthest : 0, locAlong);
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
        // Nearest the start since the turn: on the turn, where the hiker turned.
        backM = back ? Math.min(backM == null ? locAlong : backM, locAlong) : null;

        Alert close = close();
        return close == null ? List.of() : List.of(close);
    }

    /** The length once round a loop whose ends are within LOOP_CLOSE_M, or null for any other walk. */
    private Double roundM(double total) {
        if (!loop) return null;
        double[] a = line[0];
        double[] b = line[line.length - 1];
        double gap = metres(a[0], a[1], b[0], b[1]);
        return gap <= LOOP_CLOSE_M ? total + gap : null;
    }

    /** `m` metres round a loop of length `round`, as the shorter way: between -round/2 and round/2. */
    private static double wrap(double m, double round) {
        double r = ((m % round) + round) % round;
        return r > round / 2 ? r - round : r;
    }

    /**
     * onward: going on from `fromM` the way the hiker walks (`dir` 1 as drawn, -1 back) costs its
     * metres, going back BACKWARD_COST times them, and each metre off the line OFF_WEIGHT.
     */
    private static java.util.function.ToDoubleFunction<double[]> onward(double fromM, int dir) {
        return p -> {
            double on = dir * (p[0] - fromM);
            return (on >= 0 ? on : BACKWARD_COST * -on) + OFF_WEIGHT * p[1];
        };
    }

    /**
     * Walked along the plan, as hiking mode's doneM: both legs on an out-and-back, and counted
     * from the furthest point reached either way until the hiker is HOLD_M back from it.
     */
    private double walked() {
        if (netM != null) return Math.abs(netM);
        double hold = s.turnFallM() / 2;
        double nearest = backM == null ? along : backM;
        double countM = back
                ? (along - nearest < hold ? nearest : along)
                : (furthest - along < hold ? furthest : along);
        return back || outAndBack ? (furthest - joinedAt) + (furthest - countM) : Math.max(0, countM - joinedAt);
    }

    private Alert close() {
        // On a loop whose way round is not yet known, nothing is known to be in front.
        if (netM != null) return null;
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
     * linePasses (src/lib/map/profile.ts): one candidate per pass of the line, a local minimum of
     * distance off it no more than 25 m farther than the nearest; the cheapest by `cost` of
     * {alongM, offM} wins. Returns {alongM, offM}.
     */
    private double[] locate(double lon, double lat, java.util.function.ToDoubleFunction<double[]> cost) {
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
        double[] chosen = null;
        double best = Double.POSITIVE_INFINITY;
        for (int i = 0; i < n; i++) {
            if (offs[i] > bestOff + CONTINUITY_SLACK_M) continue;
            if (i > 0 && offs[i] > offs[i - 1]) continue;
            if (i < n - 1 && offs[i] >= offs[i + 1]) continue;
            double[] pass = {alongs[i], offs[i]};
            double c = cost.applyAsDouble(pass);
            if (chosen == null || c < best) {
                chosen = pass;
                best = c;
            }
        }
        return chosen;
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
