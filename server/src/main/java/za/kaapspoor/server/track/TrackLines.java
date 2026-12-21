package za.kaapspoor.server.track;

import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.locationtech.jts.geom.LineString;
import org.locationtech.jts.geom.MultiLineString;
import org.locationtech.jts.geom.PrecisionModel;

/** Converts between the wire form (segments of [lon, lat]) and a JTS multi-line in SRID 4326. */
public final class TrackLines {

    private static final GeometryFactory FACTORY = new GeometryFactory(new PrecisionModel(), 4326);

    private TrackLines() {}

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
}
