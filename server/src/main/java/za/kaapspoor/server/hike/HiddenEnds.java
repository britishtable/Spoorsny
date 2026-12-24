package za.kaapspoor.server.hike;

/** The part of a hike's line nobody but its owner is shown when "hide the ends" is on. */
public final class HiddenEnds {

    /** Metres, in a straight line, hidden around a track's first and last point. The phone's HIDDEN_END_M. */
    public static final int RADIUS_M = 300;

    private HiddenEnds() {}

    /** SQL: true when the geography point is within RADIUS_M of the first or last point of the track line. */
    public static String insideSql(String pointExpr, String lineExpr) {
        String line = "(" + lineExpr + ")::geometry";
        String first = "ST_StartPoint(ST_GeometryN(" + line + ", 1))::geography";
        String last = "ST_EndPoint(ST_GeometryN(" + line + ", ST_NumGeometries(" + line + ")))::geography";
        return "(ST_DWithin(" + pointExpr + ", " + first + ", " + RADIUS_M + ")"
                + " or ST_DWithin(" + pointExpr + ", " + last + ", " + RADIUS_M + "))";
    }
}
