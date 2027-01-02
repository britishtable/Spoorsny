package za.kaapspoor.server.hike;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/** Users, hikes with their lines, friendships and blocks put straight into the tables, for the sharing tests. */
public final class ShareFixtures {

    /** A point in Tokai, well away from anything the tests care about. */
    public static final double LON = 18.40;
    public static final double LAT = -33.95;
    private static final double M_PER_DEG_LAT = 110_922;
    private static final double M_PER_DEG_LON = 111_320 * Math.cos(Math.toRadians(LAT));

    private final JdbcTemplate jdbc;

    public ShareFixtures(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** [longitude, latitude] of the point east and north of the known point by so many metres (roughly). */
    public static double[] at(double eastM, double northM) {
        return new double[] {LON + eastM / M_PER_DEG_LON, LAT + northM / M_PER_DEG_LAT};
    }

    /** A straight run between two offsets, with a vertex about every {@code stepM} metres, both ends included. */
    public static List<double[]> run(double e0, double n0, double e1, double n1, double stepM) {
        double length = Math.hypot(e1 - e0, n1 - n0);
        int steps = Math.max(1, (int) Math.round(length / stepM));
        List<double[]> out = new ArrayList<>();
        for (int i = 0; i <= steps; i++) {
            out.add(at(e0 + (e1 - e0) * i / steps, n0 + (n1 - n0) * i / steps));
        }
        return out;
    }

    public static String wkt(List<double[]> points) {
        StringBuilder s = new StringBuilder("MULTILINESTRING((");
        for (int i = 0; i < points.size(); i++) {
            s.append(i == 0 ? "" : ",").append(String.format(Locale.ROOT, "%.7f %.7f", points.get(i)[0], points.get(i)[1]));
        }
        return s.append("))").toString();
    }

    public UUID user(String name) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, email_verified, display_name, created_at) values (?, ?, true, ?, now())",
                id, name.toLowerCase(Locale.ROOT).replace(' ', '.') + "-" + id + "@example.com", name);
        return id;
    }

    /**
     * A finished hike with "hide the ends" on. With a line (WKT of a MultiLineString) it has figures: 12.4 km, 860 m up,
     * 4 h 10 moving. Null is a hike with none.
     */
    public UUID hike(UUID owner, String visibility, String lineWkt) {
        return hike(owner, visibility, lineWkt, Instant.now().minusSeconds(3600));
    }

    /** A hike that took five hours, or with a null finish one still under way. */
    public UUID hike(UUID owner, String visibility, String lineWkt, Instant finishedAt) {
        UUID id = UUID.randomUUID();
        OffsetDateTime finished = finishedAt == null ? null : finishedAt.atOffset(ZoneOffset.UTC);
        jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, title, hide_ends, started_at,"
                        + " finished_at, client_updated_at, revision, received_at)"
                        + " values (?, ?, ?, 'PRIVATE', 'Tokai loop', true, ?, ?, now(), 1, now())",
                id, owner, visibility, finished == null ? OffsetDateTime.now().minusHours(1) : finished.minusHours(5), finished);
        if (lineWkt != null) {
            line(id, lineWkt);
        }
        return id;
    }

    /** Gives the hike a line of its own, as a recording of 12.4 km, 860 m up, 4 h 10 moving. Its file is not put in storage. */
    public void line(UUID hike, String lineWkt) {
        jdbc.update("update hike set line = ST_GeogFromText(?), line_source = 'RECORDED', file_id = gen_random_uuid(), file_bytes = 10,"
                + " distance_m = 12400, ascent_m = 860, moving_s = 15000 where id = ?", lineWkt, hike);
    }

    /** A hike logged by hand, with no times: {@code day} may be null. Unconfirmed is how V30 finds every old one. */
    public UUID byHand(UUID owner, String visibility, java.time.LocalDate day, boolean confirmed) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, title, notes, hiked_on, share_confirmed,"
                        + " client_updated_at, revision, received_at)"
                        + " values (?, ?, ?, 'PRIVATE', 'Echo Valley', 'My own note', ?, ?, now(), 1, now())",
                id, owner, visibility, day, confirmed);
        return id;
    }

    /** A live photo on the hike, pinned at [lon, lat] (or unpinned for null), taken so many seconds ago. */
    public UUID photo(UUID owner, UUID hike, double[] pin, long takenSecondsAgo) {
        UUID id = UUID.randomUUID();
        String wkt = pin == null ? null : String.format(Locale.ROOT, "POINT(%.7f %.7f)", pin[0], pin[1]);
        jdbc.update("insert into photo (id, user_id, hike_id, description, taken_at, pin, pin_along_m, width, height,"
                        + " full_bytes, thumb_bytes, client_updated_at, revision, received_at)"
                        + " values (?, ?, ?, 'The view', now() - make_interval(secs => ?),"
                        + " case when ?::text is null then null else ST_GeogFromText(?::text) end, ?, 1600, 1200, 1000, 100, now(), 1, now())",
                id, owner, hike, (double) takenSecondsAgo, wkt, wkt, pin == null ? null : 100.0);
        return id;
    }

    /** A photo taken at a moment of the walk, or at none that is known. */
    public UUID photo(UUID owner, UUID hike, double[] pin, java.time.Instant takenAt) {
        UUID id = photo(owner, hike, pin, 0);
        jdbc.update("update photo set taken_at = ?::timestamptz where id = ?", takenAt == null ? null : takenAt.toString(), id);
        return id;
    }

    public void befriend(UUID a, UUID b) {
        jdbc.update("insert into friendship (user_a, user_b, created_at)"
                + " select least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now() on conflict do nothing", a, b, a, b);
    }

    public void block(UUID blocker, UUID blocked) {
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", blocker, blocked);
    }

    /** Metres from a line (segments of [lon, lat]) to a point, as PostGIS measures it: the vertices and all between. */
    public double metresFrom(double[][][] line, double[] point) {
        return jdbc.queryForObject("select ST_Distance(ST_GeogFromText(?), ST_GeogFromText(?))", Double.class,
                wktOf(line), String.format(Locale.ROOT, "POINT(%.7f %.7f)", point[0], point[1]));
    }

    public double lengthM(double[][][] line) {
        return jdbc.queryForObject("select ST_Length(ST_GeogFromText(?))", Double.class, wktOf(line));
    }

    private static String wktOf(double[][][] line) {
        StringBuilder s = new StringBuilder("MULTILINESTRING(");
        for (int i = 0; i < line.length; i++) {
            s.append(i == 0 ? "(" : ",(");
            for (int j = 0; j < line[i].length; j++) {
                s.append(j == 0 ? "" : ",").append(line[i][j][0]).append(' ').append(line[i][j][1]);
            }
            s.append(')');
        }
        return s.append(')').toString();
    }
}
