package za.kaapspoor.server.hike;

/**
 * The hidden ends of a hike: everything inside the hidden zones of the two ends of its track. A zone is a
 * circle of its owner's for one place, centred a random way off it and kept (V25__hide_zones.sql makes them
 * as tracks are written), so where a line stops does not say what it stops short of, and every hike from the
 * place stops at the same circle. At least {@link #PROMISED_M} metres around each end is always inside.
 *
 * <p>SQL only, so the cut is made by PostGIS on the stored line and nothing untrimmed is ever read into the
 * server for someone who is not the owner. Everything here fails closed: a track without both of its zones,
 * or with a zone that is not its owner's or does not hide {@link #PROMISED_M} around the end, has no line to
 * show and nothing outside its hidden ends.
 *
 * <p>Changing how a line is cut (the metres, the margin, the zones' radius, or the SQL below) needs a migration that
 * marks every kept map picture stale: {@code update hike_map_picture set stale = true}. V31's triggers see a line, a
 * zone or a hike change, and cannot see this code change. Without it an old picture is still refused when it is opened,
 * but until then it is listed, and its owner's app is told that it is current.
 */
public final class HiddenEnds {

    /** Metres, in a straight line, hidden around a track's first and last point at the very least. */
    public static final int PROMISED_M = 300;

    /**
     * The circles cut from a line are drawn this much wider, as polygons of 32 pieces a quarter turn: a
     * polygon's sides run inside its circle, and the wider one keeps every side outside the zone.
     */
    private static final int CUT_MARGIN_M = 2;

    private static final String ZONES = "hide_zone start_zone cross join hide_zone end_zone";

    private HiddenEnds() {}

    /**
     * SQL: true only when the geography point is shown to lie outside both zones of the track with this
     * alias; false when it is inside either, or there is nothing sound to measure against. Never null.
     */
    public static String outsideSql(String pointExpr, String track) {
        return "exists (select 1 from " + ZONES + " where " + sound(track) + " and " + outsideBoth(pointExpr) + ")";
    }

    /**
     * SQL: the line of the track with this alias, as a MultiLineString geometry, without what lies inside
     * either zone; null when nothing is left. The cut is made with ST_Difference, and then every piece is
     * measured again on its own: a piece that still comes inside either zone is left out whole. (GEOS 3.9
     * hands a line back uncut when it runs from the middle of a circle straight at one of the polygon's
     * corners; the second check means a wrong cut can only ever show less.)
     */
    public static String trimmedSql(String track) {
        return "(select ST_Multi(ST_Collect(hidden_ends_piece.geom order by hidden_ends_piece.path)) from "
                + ZONES + " cross join lateral ST_Dump(ST_CollectionExtract(ST_Difference("
                + track + ".line::geometry, ST_Union(" + circle("start_zone") + ", " + circle("end_zone")
                + ")), 2)) hidden_ends_piece where " + sound(track) + " and " + outsideBoth("hidden_ends_piece.geom::geography") + ")";
    }

    /**
     * SQL: how much of the track's line others are shown, from 0 to 1. A hike's distance and climb are given to
     * others for that part only, while {@link FiguresOthersSee} says so: the whole distance beside the visible line would say how far inside the zone the
     * hiker started, and the roads there would do the rest.
     */
    public static String shownShareSql(String track) {
        return "coalesce(ST_Length(" + trimmedSql(track) + "::geography) / nullif(ST_Length(" + track + ".line), 0), 0)";
    }

    /** True when the two zones are the track's own, its owner's, and hide enough around each end. */
    private static String sound(String track) {
        String line = track + ".line::geometry";
        return "start_zone.id = " + track + ".start_zone_id"
                + " and end_zone.id = " + track + ".end_zone_id"
                + " and start_zone.user_id = " + track + ".user_id and end_zone.user_id = " + track + ".user_id"
                + " and " + covers("start_zone", "ST_StartPoint(ST_GeometryN(" + line + ", 1))")
                + " and " + covers("end_zone", "ST_EndPoint(ST_GeometryN(" + line + ", ST_NumGeometries(" + line + ")))");
    }

    private static String covers(String zone, String endExpr) {
        return "ST_DWithin(" + zone + ".centre, " + endExpr + "::geography, " + zone + ".radius_m - " + PROMISED_M + ")";
    }

    private static String outsideBoth(String expr) {
        return "not ST_DWithin(" + expr + ", start_zone.centre, start_zone.radius_m)"
                + " and not ST_DWithin(" + expr + ", end_zone.centre, end_zone.radius_m)";
    }

    private static String circle(String zone) {
        return "ST_Buffer(" + zone + ".centre, " + zone + ".radius_m + " + CUT_MARGIN_M + ", 'quad_segs=32')::geometry";
    }
}
