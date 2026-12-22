package za.kaapspoor.server.forecast;

import java.time.Duration;

/** This caller has had its share of MET calls, and nothing is cached for the position. */
public class ForecastLimitedException extends MetUnavailableException {

    ForecastLimitedException(Duration retryAfter) {
        super("Too many forecasts asked for by one caller", retryAfter, null);
    }
}
