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

    private static final String SQL = "select ST_AsText(case when h.user_id = ? or not h.hide_ends"
            + " then t.line::geometry else " + HiddenEnds.trimmedSql("t") + " end)"
            + " from hike h join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null"
            + " where h.id = ?";

    private static final String WITHOUT_ENDS = "select ST_AsText(" + HiddenEnds.trimmedSql("t") + ")"
            + " from hike h join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null"
            + " where h.id = ?";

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
