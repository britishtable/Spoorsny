package za.kaapspoor.server.ownroute;

import java.util.Arrays;
import java.util.List;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.locationtech.jts.geom.LineString;
import org.locationtech.jts.geom.MultiLineString;
import org.locationtech.jts.geom.PrecisionModel;
import org.locationtech.jts.io.ParseException;
import org.locationtech.jts.io.WKTReader;
import org.locationtech.jts.io.WKTWriter;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Lines and their figures, of hikes and of routes to follow: what is accepted, and the way between the wire form
 * (segments of [lon, lat]) and a JTS multi-line in SRID 4326.
 */
public final class OwnRouteLines {

    static final double MAX_DISTANCE_M = 5_000_000;
    static final int MAX_ASCENT_M = 100_000;
    static final int MAX_MOVING_S = 30 * 24 * 60 * 60;
    static final int MAX_MARK = 10_000;
    static final int MAX_POINTS = 2000;

    private static final GeometryFactory FACTORY = new GeometryFactory(new PrecisionModel(), 4326);

    private OwnRouteLines() {}

    public static MultiLineString toGeography(double[][][] segments) {
        LineString[] lines = new LineString[segments.length];
        for (int i = 0; i < segments.length; i++) {
            Coordinate[] coords = new Coordinate[segments[i].length];
            for (int j = 0; j < coords.length; j++) {
                coords[j] = new Coordinate(segments[i][j][0], segments[i][j][1]);
            }
            lines[i] = FACTORY.createLineString(coords);
        }
        return FACTORY.createMultiLineString(lines);
    }

    public static double[][][] fromGeography(MultiLineString line) {
        double[][][] out = new double[line.getNumGeometries()][][];
        for (int i = 0; i < out.length; i++) {
            Coordinate[] coords = line.getGeometryN(i).getCoordinates();
            out[i] = new double[coords.length][];
            for (int j = 0; j < coords.length; j++) {
                out[i][j] = new double[] {coords[j].x, coords[j].y};
            }
        }
        return out;
    }

    /** Null for null. */
    public static String toWkt(double[][][] line) {
        return line == null ? null : new WKTWriter().write(toGeography(line));
    }

    /** Null for null. */
    public static double[][][] fromWkt(String wkt) {
        if (wkt == null) {
            return null;
        }
        try {
            return fromGeography((MultiLineString) new WKTReader().read(wkt));
        } catch (ParseException e) {
            throw new IllegalStateException("A stored line is unreadable", e);
        }
    }

    /** As it is checked and kept. One with something missing in it is a 400. */
    public static double[][][] fromLists(List<List<List<Double>>> line) {
        if (line == null) {
            return null;
        }
        try {
            return line.stream().map(segment -> segment.stream().map(OwnRouteLines::fromList).toArray(double[][]::new))
                    .toArray(double[][][]::new);
        } catch (NullPointerException e) {
            throw new BadRequestException("Every point is [longitude, latitude] within range.");
        }
    }

    /** Null for null. */
    public static List<List<List<Double>>> toLists(double[][][] line) {
        return line == null ? null : Arrays.stream(line)
                .map(segment -> Arrays.stream(segment).map(p -> List.of(p[0], p[1])).toList()).toList();
    }

    public static double[] fromList(List<Double> numbers) {
        return numbers.stream().mapToDouble(Double::doubleValue).toArray();
    }

    /** Any of them may be null, which says nothing. */
    public static void checkFigures(Double distanceM, Integer ascentM, Integer movingS, Integer mark, String markName) {
        if (distanceM != null && !(distanceM >= 0 && distanceM <= MAX_DISTANCE_M)) {
            throw new BadRequestException("Distance must be between 0 and 5,000,000 m.");
        }
        if (ascentM != null && (ascentM < 0 || ascentM > MAX_ASCENT_M)) {
            throw new BadRequestException("Ascent must be between 0 and 100,000 m.");
        }
        if (movingS != null && (movingS < 0 || movingS > MAX_MOVING_S)) {
            throw new BadRequestException("Moving time must be between 0 and 30 days.");
        }
        if (mark != null && (mark < 0 || mark > MAX_MARK)) {
            throw new BadRequestException(markName + " must be between 0 and 10,000.");
        }
    }

    /** Either may be null. */
    public static void check(double[] bbox, double[][][] line) {
        if (bbox != null) {
            if (bbox.length != 4) {
                throw new BadRequestException("bbox must be [west, south, east, north].");
            }
            if (!lonOk(bbox[0]) || !latOk(bbox[1]) || !lonOk(bbox[2]) || !latOk(bbox[3])) {
                throw new BadRequestException("bbox is out of range.");
            }
        }
        if (line != null) {
            int points = 0;
            for (double[][] segment : line) {
                if (segment == null || segment.length < 2) {
                    throw new BadRequestException("Every line segment needs at least two points.");
                }
                points += segment.length;
                if (points > MAX_POINTS) {
                    throw new BadRequestException("A line can have at most " + MAX_POINTS + " points.");
                }
                for (double[] p : segment) {
                    if (p == null || p.length != 2 || !lonOk(p[0]) || !latOk(p[1])) {
                        throw new BadRequestException("Every point is [longitude, latitude] within range.");
                    }
                }
            }
        }
    }

    private static boolean lonOk(double v) {
        return v >= -180 && v <= 180;
    }

    private static boolean latOk(double v) {
        return v >= -90 && v <= 90;
    }
}
