package za.kaapspoor.server.hike;

import java.util.List;
import java.util.UUID;
import org.locationtech.jts.geom.MultiLineString;
import org.locationtech.jts.io.ParseException;
import org.locationtech.jts.io.WKTReader;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.track.TrackLines;

/**
 * A hike's line as one viewer gets it: whole for its owner, and for anyone else without the hidden ends
 * when the hike hides them. The line is only ever read through the hike's own, live track: hike.track_id
 * has no foreign key, so a hike may name a track that isn't there yet or isn't its owner's. This does not
 * check who may see the hike: callers ask {@link HikeAccess} first.
 */
@Component
public class SharedLines {

    /** What anyone but the owner is given of the line: every answer to a friend, and the stamp, is made from this. */
    private static final String FRIENDS_LINE = "case when not h.hide_ends then t.line::geometry else "
            + HiddenEnds.trimmedSql("t") + " end";

    private static final String SQL = "select ST_AsText(case when h.user_id = ? then t.line::geometry else " + FRIENDS_LINE + " end)"
            + " from hike h join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null"
            + " where h.id = ?";

    private static final String WITHOUT_ENDS = "select ST_AsText(" + HiddenEnds.trimmedSql("t") + ")"
            + " from hike h join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null"
            + " where h.id = ?";

    /**
     * The line friends get, with its stamp: a SHA-256 of that very line. So the stamp changes when the ends are hidden
     * or shown, and with the line, the zones and the way of cutting. Both come from one statement, so a stamp is never
     * that of another line than the one it is sent with. Whether friends may open the hike at all is not asked here.
     */
    private static final String AS_FRIENDS = "with friends as materialized (select " + FRIENDS_LINE + " as line"
            + " from hike h join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null"
            + " where h.id = ? and h.deleted_at is null)"
            + " select ST_AsText(line), encode(sha256(ST_AsBinary(line, 'NDR')), 'hex') from friends"
            + " where line is not null and not ST_IsEmpty(line)";

    /** The line a hike's friends get, and its stamp, which goes to the hike's owner only; both null when they get none. */
    public record Stamped(double[][][] line, String stamp) {}

    private final JdbcTemplate jdbc;

    SharedLines(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Segments of [longitude, latitude], or null when there is no line to give. A null viewer gets what anyone but the owner gets. */
    public double[][][] lineFor(UUID viewer, UUID hikeId) {
        return read(jdbc.query(SQL, (rs, n) -> rs.getString(1), viewer, hikeId));
    }

    /** The same without the hidden ends whoever asks and whatever the hike says; null when nothing is left. */
    public double[][][] withoutEnds(UUID hikeId) {
        return read(jdbc.query(WITHOUT_ENDS, (rs, n) -> rs.getString(1), hikeId));
    }

    /** What anyone but the owner is given of the line now, with its stamp. */
    public Stamped asFriends(UUID hikeId) {
        return jdbc.query(AS_FRIENDS, (rs, n) -> new Stamped(read(List.of(rs.getString(1))), rs.getString(2)), hikeId)
                .stream().findFirst().orElse(new Stamped(null, null));
    }

    /** The stamp of the line the hike's friends get now, or null. */
    public String stamp(UUID hikeId) {
        return asFriends(hikeId).stamp();
    }

    private static double[][][] read(List<String> wkt) {
        if (wkt.isEmpty() || wkt.get(0) == null) {
            return null;
        }
        try {
            MultiLineString line = (MultiLineString) new WKTReader().read(wkt.get(0));
            return line.isEmpty() ? null : TrackLines.fromGeography(line);
        } catch (ParseException e) {
            throw new IllegalStateException("Stored track line is unreadable", e);
        }
    }
}
