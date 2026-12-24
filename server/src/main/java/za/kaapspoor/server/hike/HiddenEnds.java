package za.kaapspoor.server.hike;

/**
 * The hidden ends of a hike: everything within {@link #RADIUS_M} metres, in a straight line, of where its
 * track starts and where it ends. SQL only, so the cut is made by PostGIS on the stored line and nothing
 * untrimmed is ever read into the server for someone who is not the owner.
 */
public final class HiddenEnds {

    /** Metres, in a straight line, hidden around a track's first and last point. The phone's HIDDEN_END_M. */
    public static final int RADIUS_M = 300;

    /**
     * The circles cut from a line are drawn this much wider, as polygons of 32 pieces a quarter turn: a
     * polygon's sides run inside its circle, and the wider one keeps every side outside RADIUS_M.
     */
    private static final int CUT_MARGIN_M = 2;

    private HiddenEnds() {}

    /** SQL: true when the geography point is within RADIUS_M of the first or last point of the track line. */
    public static String insideSql(String pointExpr, String lineExpr) {
        return "(ST_DWithin(" + pointExpr + ", " + start(lineExpr) + "::geography, " + RADIUS_M + ")"
                + " or ST_DWithin(" + pointExpr + ", " + end(lineExpr) + "::geography, " + RADIUS_M + "))";
    }

    /**
     * SQL: the line, as a MultiLineString geometry, without what lies inside either circle; null when nothing is left.
     * The cut is made with ST_Difference, and then every piece is measured again on its own: a piece that
     * still comes within RADIUS_M of either end is left out whole. (GEOS 3.9 hands a line back uncut when it
     * runs from the middle of a circle straight at one of the polygon's corners; the second check means a
     * wrong cut can only ever show less.)
     */
    public static String trimmedSql(String lineExpr) {
        String cut = "ST_CollectionExtract(ST_Difference((" + lineExpr + ")::geometry, ST_Union("
                + circle(start(lineExpr)) + ", " + circle(end(lineExpr)) + ")), 2)";
        return "(select ST_Multi(ST_Collect(hidden_ends_piece.geom order by hidden_ends_piece.path))"
                + " from ST_Dump(" + cut + ") hidden_ends_piece"
                + " where not " + insideSql("hidden_ends_piece.geom::geography", lineExpr) + ")";
    }

    private static String start(String lineExpr) {
        return "ST_StartPoint(ST_GeometryN((" + lineExpr + ")::geometry, 1))";
    }

    private static String end(String lineExpr) {
        return "ST_EndPoint(ST_GeometryN((" + lineExpr + ")::geometry, ST_NumGeometries((" + lineExpr + ")::geometry)))";
    }

    private static String circle(String pointExpr) {
        return "ST_Buffer(" + pointExpr + "::geography, " + (RADIUS_M + CUT_MARGIN_M) + ", 'quad_segs=32')::geometry";
    }
}
