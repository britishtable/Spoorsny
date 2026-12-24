package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.premium.PremiumFixtures.at;
import static za.kaapspoor.server.premium.PremiumFixtures.grant;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.premium.PremiumApi.User;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = "kaapspoor.premium.mode=ON")
class PremiumApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    private PremiumApi api;
    private Instant now;

    @BeforeEach
    void clean() {
        clock.reset();
        TestData.wipe(jdbc);
        api = new PremiumApi(mvc, json, jdbc);
        now = clock.instant();
    }

    @Test
    void signedOutIs401() throws Exception {
        mvc.perform(get("/api/v1/me/premium")).andExpect(status().isUnauthorized());
    }

    @Test
    void aDeletedAccountIs401() throws Exception {
        User u = api.user("Gone");
        jdbc.update("update app_user set deleted_at = now() where id = ?", u.id());
        api.premium(u).andExpect(status().isUnauthorized());
    }

    @Test
    void aNewAccountIsFreeWithFreeLimits() throws Exception {
        User u = api.user("New");
        api.premium(u).andExpect(status().isOk())
                .andExpect(jsonPath("$.premium").value(false))
                .andExpect(jsonPath("$.until").doesNotExist())
                .andExpect(jsonPath("$.state").doesNotExist())
                .andExpect(jsonPath("$.willRenew").value(false))
                .andExpect(jsonPath("$.trial").value(false))
                .andExpect(jsonPath("$.foundingTester").value(false))
                .andExpect(jsonPath("$.trialAvailable").value(true))
                .andExpect(jsonPath("$.freeRegionGroup").doesNotExist())
                .andExpect(jsonPath("$.freeRegionChangeFrom").doesNotExist())
                .andExpect(jsonPath("$.limits.photosPerHike").value(20))
                .andExpect(jsonPath("$.limits.photoBytes").value(500_000_000L))
                .andExpect(jsonPath("$.asOf").value(now.toString()));
    }

    @Test
    void aSubscriberSeesTheirPlan() throws Exception {
        User u = api.user("Subscriber");
        Instant end = now.plus(Duration.ofDays(200));
        sub(jdbc, u.id(), Source.WEB, SubState.ACTIVE, end);

        JsonNode n = api.premiumOf(u);
        assertThat(n.get("premium").asBoolean()).isTrue();
        assertThat(n.get("plan").asText()).isEqualTo("YEARLY");
        assertThat(n.get("source").asText()).isEqualTo("WEB");
        assertThat(n.get("state").asText()).isEqualTo("ACTIVE");
        assertThat(Instant.parse(n.get("until").asText())).isEqualTo(end);
        assertThat(n.get("willRenew").asBoolean()).isTrue();
        assertThat(n.get("limits").get("photosPerHike").asInt()).isEqualTo(100);
        assertThat(n.get("limits").get("photoBytes").asLong()).isEqualTo(5_000_000_000L);
    }

    @Test
    void canBuyIsFalseWithALiveSubscription() throws Exception {
        User active = api.user("Active");
        sub(jdbc, active.id(), Source.PLAY, SubState.ACTIVE, now.plus(Duration.ofDays(20)));
        assertThat(api.premiumOf(active).get("canBuy").asBoolean()).isFalse();

        User held = api.user("On hold");
        sub(jdbc, held.id(), Source.PLAY, SubState.ON_HOLD, now.minus(Duration.ofDays(3)));
        JsonNode n = api.premiumOf(held);
        assertThat(n.get("premium").asBoolean()).isFalse();
        assertThat(n.get("canBuy").asBoolean()).isFalse();
        assertThat(n.get("state").asText()).isEqualTo("ON_HOLD");
        assertThat(n.get("source").asText()).isEqualTo("PLAY");

        jdbc.update("update subscription set state = 'EXPIRED' where user_id = ?", held.id());
        assertThat(api.premiumOf(held).get("canBuy").asBoolean()).isTrue();
    }

    @Test
    void canBuyIsTrueForAnyoneWhenTheModeIsOn() throws Exception {
        User ordinary = api.user("Ordinary");
        User tester = api.user("Tester");
        jdbc.update("update app_user set founding_tester = true where id = ?", tester.id());

        assertThat(api.premiumOf(ordinary).get("canBuy").asBoolean()).isTrue();
        assertThat(api.premiumOf(tester).get("canBuy").asBoolean()).isTrue();
        assertThat(api.premiumOf(tester).get("foundingTester").asBoolean()).isTrue();
    }

    @Test
    void aGrantGivesPremiumWithNoPlanAndStillLetsThemBuy() throws Exception {
        User u = api.user("Granted");
        grant(jdbc, u.id(), "SUPPORT", null);
        JsonNode n = api.premiumOf(u);
        assertThat(n.get("premium").asBoolean()).isTrue();
        assertThat(n.hasNonNull("until")).isFalse();
        assertThat(n.hasNonNull("plan")).isFalse();
        assertThat(n.get("canBuy").asBoolean()).isTrue();
        assertThat(n.get("limits").get("photosPerHike").asInt()).isEqualTo(100);
    }

    @Test
    void trialAvailableGoesFalseOnceUsed() throws Exception {
        User u = api.user("Trial");
        assertThat(api.premiumOf(u).get("trialAvailable").asBoolean()).isTrue();
        jdbc.update("update app_user set trial_used_at = ? where id = ?", at(now), u.id());
        assertThat(api.premiumOf(u).get("trialAvailable").asBoolean()).isFalse();
    }

    @Test
    void freeRegionChangeFromIsThirtyDaysOn() throws Exception {
        User u = api.user("Free map");
        jdbc.update("update app_user set free_region_group = 'drakensberg', free_region_chosen_at = ? where id = ?",
                at(now), u.id());
        JsonNode n = api.premiumOf(u);
        assertThat(n.get("freeRegionGroup").asText()).isEqualTo("drakensberg");
        assertThat(Instant.parse(n.get("freeRegionChangeFrom").asText())).isEqualTo(now.plus(Duration.ofDays(30)));
    }

    @Test
    void oneAccountNeverSeesAnothers() throws Exception {
        User payer = api.user("Payer");
        User other = api.user("Other");
        sub(jdbc, payer.id(), Source.WEB, SubState.ACTIVE, now.plus(Duration.ofDays(20)));
        grant(jdbc, payer.id(), "OWNER", null);

        JsonNode n = api.premiumOf(other);
        assertThat(n.get("premium").asBoolean()).isFalse();
        assertThat(n.hasNonNull("source")).isFalse();
        assertThat(n.get("canBuy").asBoolean()).isTrue();
        assertThat(api.premiumOf(payer).get("premium").asBoolean()).isTrue();
    }
}
