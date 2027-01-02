package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.premium.PremiumFixtures.grant;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.premium.PremiumApi.User;

/** During the closed test, nobody is limited who cannot get premium. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = "kaapspoor.premium.mode=TESTERS")
class RegionLimitTestersModeTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    private PremiumApi api;
    private Instant ended;

    @BeforeEach
    void clean() {
        clock.reset();
        TestData.wipe(jdbc);
        api = new PremiumApi(mvc, json, jdbc);
        ended = clock.instant().minus(Duration.ofDays(3));
    }

    @Test
    void aTesterAndAnAdminAreLimited() throws Exception {
        User tester = api.user("Tester");
        jdbc.update("update app_user set founding_tester = true where id = ?", tester.id());
        for (User u : new User[] {tester, api.admin()}) {
            grant(jdbc, u.id(), "SUPPORT", ended);
            for (JsonNode n : new JsonNode[] {api.premiumOf(u), choose(u)}) {
                assertThat(n.get("regionLimit").asBoolean()).isTrue();
                assertThat(Instant.parse(n.get("endedAt").asText())).isEqualTo(ended);
            }
        }
    }

    @Test
    void anOrdinaryAccountIsNotLimitedAndNothingEnded() throws Exception {
        User u = api.user("Ordinary");
        grant(jdbc, u.id(), "SUPPORT", ended);
        for (JsonNode n : new JsonNode[] {api.premiumOf(u), choose(u)}) {
            assertThat(n.get("regionLimit").asBoolean()).isFalse();
            assertThat(n.hasNonNull("endedAt")).isFalse();
        }
    }

    /** What Premium would allow is told only to someone who can have it. */
    @Test
    void premiumsPhotoNumbersAreOfferedToATesterAndNobodyElse() throws Exception {
        User tester = api.user("Tester");
        jdbc.update("update app_user set founding_tester = true where id = ?", tester.id());
        assertThat(api.premiumOf(tester).get("premiumLimits").get("photosPerHike").asInt()).isEqualTo(100);
        assertThat(api.premiumOf(api.user("Ordinary")).has("premiumLimits")).isFalse();
    }

    @Test
    void aPhoneSignedOutIsNotLimited() throws Exception {
        mvc.perform(get("/api/v1/premium/mode")).andExpect(status().isOk()).andExpect(jsonPath("$.limit").value(false));
    }

    private JsonNode choose(User u) throws Exception {
        return api.read(mvc.perform(put("/api/v1/me/premium/free-region").header("Authorization", u.auth())
                .contentType(MediaType.APPLICATION_JSON).content("{\"group\": \"cape-town\"}"))
                .andExpect(status().isOk()));
    }
}
