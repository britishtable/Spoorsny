package za.kaapspoor.server.forecast;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public final class ForecastDtos {

    private ForecastDtos() {}

    /**
     * From {@code time} for {@code stepH} hours. Temperature, wind, cloud, fog and humidity are the
     * values at {@code time}; rain and symbol cover the step. What MET did not give is absent.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ForecastHour(
            @Schema(requiredMode = REQUIRED) Instant time,
            @Schema(requiredMode = REQUIRED) int stepH,
            @Schema(requiredMode = REQUIRED) double tempC,
            @Schema(requiredMode = REQUIRED) double windKmh,
            @Schema(requiredMode = REQUIRED) double windFromDeg,
            Double lowCloudPct,
            Double fogPct,
            Double humidityPct,
            Double rainMm,
            String symbol) {}

    /** One day in Johannesburg time, over the entries that start on it: the first and last may be part days. */
    public record ForecastDay(
            @Schema(requiredMode = REQUIRED) LocalDate date,
            @Schema(requiredMode = REQUIRED) double minC,
            @Schema(requiredMode = REQUIRED) double maxC,
            @Schema(requiredMode = REQUIRED) double rainMm,
            @Schema(requiredMode = REQUIRED) double maxWindKmh) {}

    /** {@code lat}, {@code lon} and {@code altitudeM} are the rounded position MET was asked about. */
    public record Forecast(
            @Schema(requiredMode = REQUIRED) Instant fetchedAt,
            @Schema(requiredMode = REQUIRED) Instant expires,
            @Schema(requiredMode = REQUIRED) double lat,
            @Schema(requiredMode = REQUIRED) double lon,
            @JsonInclude(JsonInclude.Include.NON_NULL) Integer altitudeM,
            @Schema(requiredMode = REQUIRED) List<ForecastHour> hours,
            @Schema(requiredMode = REQUIRED) List<ForecastDay> days,
            @Schema(requiredMode = REQUIRED) String credit,
            @Schema(requiredMode = REQUIRED) String licence) {}
}
