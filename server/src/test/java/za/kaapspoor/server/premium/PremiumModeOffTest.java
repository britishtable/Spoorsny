package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static za.kaapspoor.server.premium.PremiumFixtures.grant;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;
import static za.kaapspoor.server.premium.PremiumFixtures.user;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.premium.PremiumApi.User;

/** The mode left at its default, as it is everywhere until the owner sets it: nothing counts. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
class PremiumModeOffTest {

    @Autowired PremiumService premium;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired SubscriptionCheck check;
    @Autowired @Qualifier("playCashier") FakeCashier play;

    private PremiumApi api;

    @BeforeEach
    void clean() {
        clock.reset();
        play.reset();
        TestData.wipe(jdbc);
        api = new PremiumApi(mvc, json, jdbc);
    }

    @Test
    void theDefaultModeIsOff() {
        assertThat(premium.mode()).isEqualTo(PremiumMode.OFF);
    }

    @Test
    void modeOffBeatsEverything() {
        UUID user = user(jdbc);
        grant(jdbc, user, "OWNER", null);
        sub(jdbc, user, Source.WEB, SubState.ACTIVE, clock.instant().plus(Duration.ofDays(30)));

        assertThat(premium.isPremium(user)).isFalse();
        assertThat(premium.entitlement(user)).isEqualTo(Entitlement.NONE);
        assertThat(premium.hasLiveSubscription(user)).isFalse();
    }

    @Test
    void modeOffSaysFreeAndCannotBuy() throws Exception {
        User u = api.user("Granted");
        grant(jdbc, u.id(), "OWNER", null);
        sub(jdbc, u.id(), Source.PLAY, SubState.ACTIVE, clock.instant().plus(Duration.ofDays(30)));
        jdbc.update("update app_user set founding_tester = true where id = ?", u.id());

        api.premium(u).andExpect(status().isOk())
                .andExpect(jsonPath("$.premium").value(false))
                .andExpect(jsonPath("$.until").doesNotExist())
                .andExpect(jsonPath("$.state").doesNotExist())
                .andExpect(jsonPath("$.source").doesNotExist())
                .andExpect(jsonPath("$.canBuy").value(false))
                .andExpect(jsonPath("$.limits.photosPerHike").value(20))
                .andExpect(jsonPath("$.limits.photoBytes").value(500_000_000L));
        assertThat(api.premiumOf(api.admin()).get("canBuy").asBoolean()).isFalse();
    }

    @Test
    void modeOffSaysThereIsNoLimitAndNothingEnded() throws Exception {
        mvc.perform(get("/api/v1/premium/mode")).andExpect(status().isOk()).andExpect(jsonPath("$.limit").value(false));
        User u = api.user("Once had it");
        grant(jdbc, u.id(), "SUPPORT", clock.instant().minus(Duration.ofDays(3)));

        // The choice is the account's, not the mode's: it is kept for the day there is a limit.
        mvc.perform(put("/api/v1/me/premium/free-region").header("Authorization", u.auth())
                        .contentType("application/json").content("{\"group\": \"cape-town\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.regionLimit").value(false))
                .andExpect(jsonPath("$.premium").value(false))
                .andExpect(jsonPath("$.endedAt").doesNotExist())
                .andExpect(jsonPath("$.freeRegionGroup").value("cape-town"));
    }

    @Test
    void aTesterCodeIs404WhileOff() throws Exception {
        User admin = api.admin();
        Instant now = clock.instant();
        // A code can be made ahead of time, like a grant.
        JsonNode made = api.read(api.postJson(admin, "/api/v1/admin/premium/tester-codes", Map.of(
                "label", "Mountain Club", "maxUses", 5,
                "expiresAt", now.plus(Duration.ofDays(30)).toString(),
                "grantEndsAt", now.plus(Duration.ofDays(60)).toString())).andExpect(status().isCreated()));
        User u = api.user("Early");

        api.postJson(u, "/api/v1/me/premium/tester-code", Map.of("code", made.get("code").asText()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("That code isn't valid any more."));

        assertThat(jdbc.queryForObject("select count(*) from tester_code_use", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select founding_tester from app_user where id = ?", Boolean.class, u.id()))
                .isFalse();
        assertThat(jdbc.queryForObject("select count(*) from premium_grant", Integer.class)).isZero();
    }

    @Test
    void aGrantCanBePreparedWhileOffAndTheAdminIsToldItIsOff() throws Exception {
        User admin = api.admin();
        User u = api.user("Waiting");
        api.postJson(admin, "/api/v1/admin/premium/grants", Map.of("userId", u.id().toString(), "reason", "OWNER"))
                .andExpect(status().isCreated());

        api.postJson(admin, "/api/v1/admin/premium/accounts/look-up", Map.of("email", u.email()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("OFF"))
                .andExpect(jsonPath("$.entitlement.premium").value(false))
                .andExpect(jsonPath("$.grants.length()").value(1));
        assertThat(api.premiumOf(u).get("premium").asBoolean()).isFalse();
    }

    @Test
    void nothingRunsWhenTheModeIsOff() {
        UUID user = user(jdbc);
        String reference = sub(jdbc, user, Source.PLAY, SubState.ACTIVE, clock.instant().minus(Duration.ofDays(3)));

        assertThat(check.runOnce()).isZero();

        assertThat(play.calls.get()).isZero();
        assertThat(jdbc.queryForObject("select state from subscription where reference = ?", String.class, reference))
                .isEqualTo("ACTIVE");
    }

    @Test
    void buyingInTheAppIsNotAvailable() throws Exception {
        User u = api.user("Curious");
        assertThat(api.premiumOf(u).get("playAvailable").asBoolean()).isFalse();
        api.postJson(u, "/api/v1/me/premium/refresh", Map.of()).andExpect(status().isNotFound());
        assertThat(play.calls.get()).isZero();
        // With no secret set, no secret is right: not even an empty one.
        mvc.perform(post("/api/v1/billing/revenuecat").header("Authorization", "")
                .contentType("application/json").content("{\"event\": {\"id\": \"e\", \"type\": \"TEST\"}}"))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("select count(*) from billing_event", Integer.class)).isZero();
    }

    @Test
    void deletingAnAccountAsksNothingOfRevenueCat() throws Exception {
        User u = api.user("Leaving");
        api.postJson(u, "/api/v1/me/deletion", Map.of("password", "correct-horse", "removeContributions", false))
                .andExpect(status().isNoContent());
    }
}
