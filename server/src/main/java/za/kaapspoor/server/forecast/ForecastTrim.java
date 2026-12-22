package za.kaapspoor.server.forecast;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.UncheckedIOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;
import za.kaapspoor.server.forecast.ForecastDtos.ForecastDay;
import za.kaapspoor.server.forecast.ForecastDtos.ForecastHour;

/** Cuts a Locationforecast "complete" answer down to what the app shows. */
final class ForecastTrim {

    private static final ObjectMapper JSON = new ObjectMapper();

    private ForecastTrim() {}

    record Trimmed(List<ForecastHour> hours, List<ForecastDay> days) {}

    static Trimmed trim(String metJson, ZoneId zone) {
        JsonNode series;
        try {
            series = JSON.readTree(metJson).path("properties").path("timeseries");
        } catch (JsonProcessingException e) {
            throw new UncheckedIOException("MET's answer is not JSON", e);
        }
        if (!series.isArray()) {
            throw new IllegalStateException("MET's answer has no timeseries");
        }
        List<ForecastHour> hours = new ArrayList<>();
        for (JsonNode entry : series) {
            ForecastHour hour = hour(entry);
            if (hour != null) {
                hours.add(hour);
            }
        }
        return new Trimmed(List.copyOf(hours), days(hours, zone));
    }

    /** The next hour where MET gives one, else the next six; null for an entry with neither. */
    private static ForecastHour hour(JsonNode entry) {
        JsonNode data = entry.path("data");
        int stepH = data.has("next_1_hours") ? 1 : 6;
        JsonNode next = data.path(stepH == 1 ? "next_1_hours" : "next_6_hours");
        JsonNode now = data.path("instant").path("details");
        Double temp = number(now, "air_temperature");
        Double wind = number(now, "wind_speed");
        Double from = number(now, "wind_from_direction");
        if (next.isMissingNode() || temp == null || wind == null || from == null) {
            return null;
        }
        return new ForecastHour(
                Instant.parse(entry.path("time").asText()),
                stepH,
                temp,
                oneDecimal(wind * 3.6),
                from,
                number(now, "cloud_area_fraction_low"),
                number(now, "fog_area_fraction"),
                number(now, "relative_humidity"),
                number(next.path("details"), "precipitation_amount"),
                next.path("summary").path("symbol_code").asText(null));
    }

    private static List<ForecastDay> days(List<ForecastHour> hours, ZoneId zone) {
        Map<LocalDate, List<ForecastHour>> byDate = hours.stream().collect(Collectors.groupingBy(
                h -> LocalDate.ofInstant(h.time(), zone), TreeMap::new, Collectors.toList()));
        return byDate.entrySet().stream()
                .map(day -> new ForecastDay(
                        day.getKey(),
                        day.getValue().stream().mapToDouble(ForecastHour::tempC).min().orElseThrow(),
                        day.getValue().stream().mapToDouble(ForecastHour::tempC).max().orElseThrow(),
                        oneDecimal(day.getValue().stream()
                                .filter(h -> h.rainMm() != null)
                                .mapToDouble(ForecastHour::rainMm)
                                .sum()),
                        day.getValue().stream().mapToDouble(ForecastHour::windKmh).max().orElseThrow()))
                .toList();
    }

    private static Double number(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isNumber() ? value.asDouble() : null;
    }

    private static double oneDecimal(double value) {
        return Math.round(value * 10) / 10.0;
    }
}
