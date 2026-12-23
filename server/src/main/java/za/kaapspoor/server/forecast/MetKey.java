package za.kaapspoor.server.forecast;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * The position MET is asked about: 2 decimals (about 1 km) and a 50 m altitude band, so neighbouring
 * routes share one cache entry.
 */
public record MetKey(double lat, double lon, int altM) {

    /** The {@code altM} of a position with no altitude: none is sent and MET uses its own terrain height. */
    public static final int NO_ALTITUDE = Integer.MIN_VALUE;

    private static final int BAND_M = 50;

    public static MetKey of(double lat, double lon, Integer altM) {
        int band = altM == null ? NO_ALTITUDE : Math.round(altM / (float) BAND_M) * BAND_M;
        return new MetKey(cell(lat), cell(lon), band);
    }

    /** Rounded down, on the decimal digits as written. */
    private static double cell(double degrees) {
        return BigDecimal.valueOf(degrees).setScale(2, RoundingMode.FLOOR).doubleValue();
    }
}
