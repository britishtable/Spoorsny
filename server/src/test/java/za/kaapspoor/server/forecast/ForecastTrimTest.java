package za.kaapspoor.server.forecast;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import za.kaapspoor.server.forecast.ForecastDtos.ForecastDay;
import za.kaapspoor.server.forecast.ForecastDtos.ForecastHour;

/** Trimming a real MET answer (saved once, 2026-12-22) and small hand-made ones. */
class ForecastTrimTest {

    private static final ZoneId SAST = ZoneId.of("Africa/Johannesburg");

    static String fixture() throws IOException {
        try (InputStream in = ForecastTrimTest.class.getResourceAsStream("/met/cape-town-complete.json")) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static JsonNode series(String json) throws IOException {
        return new ObjectMapper().readTree(json).path("properties").path("timeseries");
    }

    @Test
    void givesHourlyEntriesFirstThenSixHourly() throws Exception {
        List<ForecastHour> hours = ForecastTrim.trim(fixture(), SAST).hours();

        int firstSix = hours.stream().map(ForecastHour::stepH).toList().indexOf(6);
        assertThat(firstSix).isPositive();
        assertThat(hours.subList(0, firstSix)).allMatch(h -> h.stepH() == 1);
        assertThat(hours.subList(firstSix, hours.size())).allMatch(h -> h.stepH() == 6);
        // No gap and no overlap: each entry starts where the one before it ends.
        for (int i = 1; i < hours.size(); i++) {
            assertThat(hours.get(i).time())
                    .isEqualTo(hours.get(i - 1).time().plusSeconds(3600L * hours.get(i - 1).stepH()));
        }
    }

    @Test
    void convertsWindToKmhAndKeepsTheOtherValues() throws Exception {
        String json = fixture();
        List<ForecastHour> hours = ForecastTrim.trim(json, SAST).hours();

        List<JsonNode> used = new ArrayList<>();
        series(json).forEach(e -> {
            if (e.path("data").has("next_1_hours") || e.path("data").has("next_6_hours")) {
                used.add(e);
            }
        });
        assertThat(hours).hasSize(used.size());
        for (int i = 0; i < hours.size(); i++) {
            ForecastHour hour = hours.get(i);
            JsonNode data = used.get(i).path("data");
            JsonNode now = data.path("instant").path("details");
            JsonNode next = data.has("next_1_hours") ? data.path("next_1_hours") : data.path("next_6_hours");
            assertThat(hour.time()).isEqualTo(Instant.parse(used.get(i).path("time").asText()));
            assertThat(hour.windKmh())
                    .isEqualTo(Math.round(now.path("wind_speed").asDouble() * 3.6 * 10) / 10.0);
            assertThat(hour.tempC()).isEqualTo(now.path("air_temperature").asDouble());
            assertThat(hour.windFromDeg()).isEqualTo(now.path("wind_from_direction").asDouble());
            assertThat(hour.lowCloudPct()).isEqualTo(now.path("cloud_area_fraction_low").asDouble());
            assertThat(hour.humidityPct()).isEqualTo(now.path("relative_humidity").asDouble());
            assertThat(hour.rainMm()).isEqualTo(next.path("details").path("precipitation_amount").asDouble());
            assertThat(hour.symbol()).isEqualTo(next.path("summary").path("symbol_code").asText());
        }
    }

    /** The spec asks for this to be checked on a real answer: MET gives fog for South Africa, short range only. */
    @Test
    void theRealAnswerCarriesFogInTheShortRangeOnly() throws Exception {
        String json = fixture();
        assertThat(series(json).get(0).path("data").path("instant").path("details").has("fog_area_fraction"))
                .isTrue();

        List<ForecastHour> hours = ForecastTrim.trim(json, SAST).hours();
        assertThat(hours).filteredOn(h -> h.stepH() == 1).allMatch(h -> h.fogPct() != null);
        assertThat(hours.get(hours.size() - 1).fogPct()).isNull();
    }

    private static String entry(String time, double temp, double wind, String period, String rain) {
        return """
                {"time":"%s","data":{"instant":{"details":{"air_temperature":%s,"wind_speed":%s,
                "wind_from_direction":180.0}},"%s":{"summary":{"symbol_code":"cloudy"},"details":{%s}}}}
                """.formatted(time, temp, wind, period,
                rain == null ? "" : "\"precipitation_amount\":" + rain);
    }

    private static String answer(String... entries) {
        return "{\"properties\":{\"timeseries\":[" + String.join(",", entries) + "]}}";
    }

    @Test
    void groupsDaysInJohannesburgTime() {
        // 22:00 UTC is midnight in Johannesburg.
        var trimmed = ForecastTrim.trim(answer(
                entry("2026-12-22T21:00:00Z", 15.0, 2.0, "next_1_hours", "0.1"),
                entry("2026-12-22T22:00:00Z", 14.0, 10.0, "next_1_hours", "0.2"),
                entry("2026-12-22T23:00:00Z", 18.0, 3.0, "next_1_hours", "0.4")), SAST);

        assertThat(trimmed.days()).containsExactly(
                new ForecastDay(LocalDate.parse("2026-12-22"), 15.0, 15.0, 0.1, 7.2),
                new ForecastDay(LocalDate.parse("2026-12-23"), 14.0, 18.0, 0.6, 36.0));
    }

    @Test
    void leavesAbsentValuesOutAndSkipsAnEntryWithNoPeriod() {
        String last = """
                {"time":"2026-12-23T00:00:00Z","data":{"instant":{"details":{"air_temperature":9.0,
                "wind_speed":1.0,"wind_from_direction":0.0}}}}
                """;

        var trimmed = ForecastTrim.trim(
                answer(entry("2026-12-22T18:00:00Z", 12.0, 1.0, "next_6_hours", null), last), SAST);

        assertThat(trimmed.hours()).containsExactly(new ForecastHour(
                Instant.parse("2026-12-22T18:00:00Z"), 6, 12.0, 3.6, 180.0, null, null, null, null, "cloudy"));
    }
}
