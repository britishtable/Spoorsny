package za.kaapspoor.server.forecast;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.TestcontainersConfig;

/** The endpoint with the MET client mocked: never the real API. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class ForecastControllerTest {

    private static final Instant FETCHED = Instant.parse("2026-12-22T19:58:02Z");
    private static final Instant EXPIRES = Instant.parse("2026-12-22T20:29:38Z");

    @Autowired MockMvc mvc;
    @MockitoBean MetClient met;

    private void answers(MetKey key) throws Exception {
        when(met.get(key, "127.0.0.1"))
                .thenReturn(new MetAnswer(ForecastTrimTest.fixture(), EXPIRES, null, FETCHED));
    }

    @Test
    void anonymousGetReturnsTheTrimmedForecastWithItsCredit() throws Exception {
        answers(MetKey.of(-33.98563, 18.43013, 1062));

        mvc.perform(get("/api/v1/forecast?lat=-33.98563&lon=18.43013&alt=1062"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.fetchedAt").value("2026-12-22T19:58:02Z"))
                .andExpect(jsonPath("$.expires").value("2026-12-22T20:29:38Z"))
                .andExpect(jsonPath("$.lat").value(-33.99))
                .andExpect(jsonPath("$.lon").value(18.43))
                .andExpect(jsonPath("$.altitudeM").value(1050))
                .andExpect(jsonPath("$.hours[0].time").value("2026-12-22T19:00:00Z"))
                .andExpect(jsonPath("$.hours[0].stepH").value(1))
                .andExpect(jsonPath("$.hours[0].windKmh").value(30.6))
                .andExpect(jsonPath("$.hours[0].fogPct").value(0.0))
                .andExpect(jsonPath("$.days[0].date").value("2026-12-22"))
                .andExpect(jsonPath("$.credit").value("Weather data: MET Norway"))
                .andExpect(jsonPath("$.licence").value("https://creativecommons.org/licenses/by/4.0/"));

        verify(met).get(MetKey.of(-33.98563, 18.43013, 1062), "127.0.0.1");
    }

    @Test
    void withNoAltitudeNoneIsReturned() throws Exception {
        answers(MetKey.of(-33.99, 18.43, null));

        mvc.perform(get("/api/v1/forecast?lat=-33.99&lon=18.43"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.altitudeM").doesNotExist());
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "lat=95&lon=18.43",
        "lat=-90.1&lon=18.43",
        "lat=-33.99&lon=180.1",
        "lat=-33.99&lon=-181",
        "lat=NaN&lon=18.43",
        "lat=-33.99&lon=Infinity",
        "lat=-33.99&lon=18.43&alt=20000",
        "lat=-33.99&lon=18.43&alt=-2147483648",
        "lat=abc&lon=18.43",
        "lat=-33.99",
    })
    void unusablePositionsAre400AndMetIsNotAsked(String query) throws Exception {
        mvc.perform(get("/api/v1/forecast?" + query))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        verifyNoInteractions(met);
    }

    @Test
    void whenMetIsUnavailableItIs503WithRetryAfterInSeconds() throws Exception {
        when(met.get(MetKey.of(-33.99, 18.43, null), "127.0.0.1"))
                .thenThrow(new MetUnavailableException("MET did not answer", Duration.ofMillis(59_500), null));

        mvc.perform(get("/api/v1/forecast?lat=-33.99&lon=18.43"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Retry-After", "60"))
                .andExpect(jsonPath("$.detail").value("The forecast is not available right now"));
    }

    @Test
    void anAnswerFromMetThatCannotBeReadIs503NotA500() throws Exception {
        when(met.get(MetKey.of(-33.99, 18.43, null), "127.0.0.1"))
                .thenReturn(new MetAnswer("<html>not a forecast</html>", EXPIRES, null, FETCHED));

        mvc.perform(get("/api/v1/forecast?lat=-33.99&lon=18.43"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Retry-After", "60"))
                .andExpect(jsonPath("$.detail").value("The forecast is not available right now"));
    }

    @Test
    void aClientOverItsLimitIs429AndIsToldApartByFlysHeader() throws Exception {
        when(met.get(MetKey.of(-33.99, 18.43, null), "203.0.113.7"))
                .thenThrow(new ForecastLimitedException(Duration.ofSeconds(12)));

        mvc.perform(get("/api/v1/forecast?lat=-33.99&lon=18.43").header("Fly-Client-IP", "203.0.113.7"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "12"))
                .andExpect(jsonPath("$.status").value(429));
    }
}
