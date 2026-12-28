package za.kaapspoor.server.hike;

import java.util.Collections;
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

    /**
     * The line without its ends, and the stamp of the line friends get: a SHA-256 of that very line, which is cut or
     * whole as the hike says. So the stamp changes when the ends are hidden or shown, and with the line, the zones and
     * the way of cutting. Null when nothing is left without the ends: there is then nothing to draw a picture from.
     * Both come from one statement, so a stamp is never that of a line other than the one it is sent with. The stamp
     * goes to the hike's owner only.
     */
    private static final String CUT = "with line as materialized (select h.hide_ends, t.line::geometry as whole, "
            + HiddenEnds.trimmedSql("t") + " as cut"
            + " from hike h join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null"
            + " where h.id = ? and h.deleted_at is null)"
            + " select case when cut is not null then"
            + " encode(sha256(ST_AsBinary(case when hide_ends then cut else whole end, 'NDR')), 'hex') end as stamp,"
            + " ST_AsText(cut) as cut from line";

    /** A hike's line without its ends, with the stamp of the line its friends get; both null when none of it is left. */
    public record Cut(double[][][] line, String stamp) {}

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

    public Cut cut(UUID hikeId) {
        return jdbc.query(CUT, (rs, n) -> new Cut(read(Collections.singletonList(rs.getString("cut"))), rs.getString("stamp")), hikeId)
                .stream().findFirst().orElse(new Cut(null, null));
    }

    /** The stamp of the line the hike's friends get now ({@link #CUT}), or null. */
    public String stamp(UUID hikeId) {
        return cut(hikeId).stamp();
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
