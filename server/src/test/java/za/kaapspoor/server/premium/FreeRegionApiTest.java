package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.premium.PremiumFixtures.at;
import static za.kaapspoor.server.premium.PremiumFixtures.grant;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.premium.PremiumApi.User;

/** The account's free offline map, and what the phone is told so that it can apply the limit. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = "kaapspoor.premium.mode=ON")
class FreeRegionApiTest {

    private static final String PATH = "/api/v1/me/premium/free-region";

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
    void theFirstChoiceIsTaken() throws Exception {
        User u = api.user("First");
        User other = api.user("Other");
        JsonNode n = api.read(choose(u, "cape-town").andExpect(status().isOk()));
        assertThat(n.get("freeRegionGroup").asText()).isEqualTo("cape-town");
        assertThat(Instant.parse(n.get("freeRegionChangeFrom").asText())).isEqualTo(now.plus(Duration.ofDays(30)));
        assertThat(n).isEqualTo(api.premiumOf(u));
        assertThat(api.premiumOf(other).hasNonNull("freeRegionGroup")).isFalse();
    }

    @Test
    void theSameAgainIsFineAndMovesNoDate() throws Exception {
        User u = api.user("Same");
        for (int daysAgo : new int[] {5, 40}) {
            Instant chosen = now.minus(Duration.ofDays(daysAgo));
            chose(u, "drakensberg", chosen);
            choose(u, "drakensberg").andExpect(status().isOk())
                    .andExpect(jsonPath("$.freeRegionGroup").value("drakensberg"))
                    .andExpect(jsonPath("$.freeRegionChangeFrom").value(chosen.plus(Duration.ofDays(30)).toString()));
        }
    }

    @Test
    void aChangeBeforeThirtyDaysIs409WithTheAccountsChoiceAndDate() throws Exception {
        User u = api.user("Early");
        Instant chosen = now.minus(Duration.ofDays(30)).plusSeconds(1);
        chose(u, "cape-town", chosen);
        choose(u, "cederberg").andExpect(status().isConflict())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.detail").value("Your free offline map can be changed once every 30 days."))
                .andExpect(jsonPath("$.premium.premium").value(false))
                .andExpect(jsonPath("$.premium.freeRegionGroup").value("cape-town"))
                .andExpect(jsonPath("$.premium.freeRegionChangeFrom").value(chosen.plus(Duration.ofDays(30)).toString()))
                .andExpect(jsonPath("$.premium.asOf").value(now.toString()));
        assertThat(api.premiumOf(u).get("freeRegionGroup").asText()).isEqualTo("cape-town");
    }

    @Test
    void aChangeAfterThirtyDaysIsTakenAndStartsThemAgain() throws Exception {
        User u = api.user("Patient");
        chose(u, "cape-town", now.minus(Duration.ofDays(30)));
        choose(u, "cederberg").andExpect(status().isOk())
                .andExpect(jsonPath("$.freeRegionGroup").value("cederberg"))
                .andExpect(jsonPath("$.freeRegionChangeFrom").value(now.plus(Duration.ofDays(30)).toString()));
        choose(u, "cape-town").andExpect(status().isConflict());
    }

    @Test
    void twoPhonesAtOnceAndOneWins() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 10; round++) {
                User u = api.user("Two phones");
                if (round % 2 == 1) {
                    chose(u, "garden-route", now.minus(Duration.ofDays(31)));
                }
                CountDownLatch go = new CountDownLatch(1);
                List<Future<JsonNode>> answers = new ArrayList<>();
                for (String group : List.of("cape-town", "cederberg")) {
                    Callable<JsonNode> ask = () -> {
                        go.await();
                        return api.read(choose(u, group));
                    };
                    answers.add(pool.submit(ask));
                }
                go.countDown();
                JsonNode a = answers.get(0).get();
                JsonNode b = answers.get(1).get();

                String kept = api.premiumOf(u).get("freeRegionGroup").asText();
                JsonNode winner = kept.equals("cape-town") ? a : b;
                JsonNode loser = kept.equals("cape-town") ? b : a;
                assertThat(winner.get("freeRegionGroup").asText()).isEqualTo(kept);
                assertThat(loser.get("status").asInt()).isEqualTo(409);
                assertThat(loser.get("premium").get("freeRegionGroup").asText()).isEqualTo(kept);
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void whatIsNotASlugIs400() throws Exception {
        User u = api.user("Typo");
        for (String bad : List.of("", "Cape-Town", "cape town", "cape_town", "caf\u00e9", "cape-town\n", "a".repeat(65))) {
            choose(u, bad).andExpect(status().isBadRequest());
        }
        mvc.perform(put(PATH).header("Authorization", u.auth()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        mvc.perform(put(PATH).header("Authorization", u.auth())).andExpect(status().isBadRequest());
        assertThat(api.premiumOf(u).hasNonNull("freeRegionGroup")).isFalse();
        choose(u, "a".repeat(64)).andExpect(status().isOk());
    }

    @Test
    void signedOutOrDeletedIs401() throws Exception {
        mvc.perform(put(PATH).contentType(MediaType.APPLICATION_JSON).content("{\"group\":\"cape-town\"}"))
                .andExpect(status().isUnauthorized());
        User u = api.user("Gone");
        jdbc.update("update app_user set deleted_at = now() where id = ?", u.id());
        choose(u, "cape-town").andExpect(status().isUnauthorized());
        assertThat(jdbc.queryForObject("select free_region_group from app_user where id = ?", String.class, u.id()))
                .isNull();
    }

    @Test
    void anyoneMayAskWhetherThereIsALimit() throws Exception {
        mvc.perform(get("/api/v1/premium/mode")).andExpect(status().isOk())
                .andExpect(content().json("{\"limit\": true}", true))
                .andExpect(header().string("Cache-Control", "max-age=600, public"));
        assertThat(api.premiumOf(api.user("Free")).get("regionLimit").asBoolean()).isTrue();
    }

    @Test
    void neverPremiumOrPremiumNowHasNoEndedAt() throws Exception {
        User u = api.user("Never");
        assertThat(api.premiumOf(u).hasNonNull("endedAt")).isFalse();
        sub(jdbc, u.id(), Source.PLAY, SubState.EXPIRED, now.minus(Duration.ofDays(90)));
        grant(jdbc, u.id(), "SUPPORT", now.plus(Duration.ofDays(1)));
        assertThat(api.premiumOf(u).hasNonNull("endedAt")).isFalse();
    }

    @Test
    void endedAtIsThePaidUpDateBeforeAndAfterTheEndIsReported() throws Exception {
        User u = api.user("Lapsed");
        Instant end = now.minus(Duration.ofDays(3));
        for (SubState state : List.of(SubState.CANCELLED, SubState.ACTIVE, SubState.EXPIRED)) {
            jdbc.update("delete from subscription where user_id = ?", u.id());
            sub(jdbc, u.id(), Source.PLAY, state, end);
            heard(u, now.minus(Duration.ofDays(1)));
            assertThat(endedAt(u)).as(state.name()).isEqualTo(end);
        }
    }

    @Test
    void endedAtOfARefundIsWhenItWasHeardOf() throws Exception {
        User u = api.user("Refunded");
        sub(jdbc, u.id(), Source.PLAY, SubState.REVOKED, now.plus(Duration.ofDays(200)));
        heard(u, now.minus(Duration.ofDays(2)));
        assertThat(endedAt(u)).isEqualTo(now.minus(Duration.ofDays(2)));
    }

    @Test
    void endedAtOnHoldIsTheDayTheHoldBegan() throws Exception {
        User u = api.user("On hold");
        // Renewal failed nine days ago, the days of grace ran out two days ago.
        sub(jdbc, u.id(), Source.PLAY, SubState.ON_HOLD, now.minus(Duration.ofDays(9)));
        heard(u, now.minus(Duration.ofDays(2)));
        assertThat(endedAt(u)).isEqualTo(now.minus(Duration.ofDays(2)));
    }

    @Test
    void endedAtIsTheLatestOfEverythingThatGavePremium() throws Exception {
        User u = api.user("Tester");
        sub(jdbc, u.id(), Source.PLAY, SubState.EXPIRED, now.minus(Duration.ofDays(60)));
        heard(u, now.minus(Duration.ofDays(60)));
        grant(jdbc, u.id(), "TESTER", now.minus(Duration.ofDays(4)));
        assertThat(endedAt(u)).isEqualTo(now.minus(Duration.ofDays(4)));

        // One taken back ends when it was taken back, whatever its date said.
        jdbc.update("update premium_grant set revoked_at = ? where user_id = ?", at(now.minus(Duration.ofDays(6))), u.id());
        assertThat(endedAt(u)).isEqualTo(now.minus(Duration.ofDays(6)));
        jdbc.update("update premium_grant set ends_at = null where user_id = ?", u.id());
        assertThat(endedAt(u)).isEqualTo(now.minus(Duration.ofDays(6)));
    }

    @Test
    void aTestPurchaseThatNeverCountedHasNoEndedAt() throws Exception {
        User u = api.user("Sandbox");
        sub(jdbc, u.id(), Source.PLAY, Plan.YEARLY, SubState.EXPIRED, now.minus(Duration.ofDays(3)), null, false, true);
        assertThat(api.premiumOf(u).hasNonNull("endedAt")).isFalse();
    }

    private Instant endedAt(User u) throws Exception {
        JsonNode n = api.premiumOf(u);
        assertThat(n.get("premium").asBoolean()).isFalse();
        return Instant.parse(n.get("endedAt").asText());
    }

    /** When the server last heard something new about the account's subscriptions. */
    private void heard(User u, Instant t) {
        jdbc.update("update subscription set updated_at = ? where user_id = ?", at(t), u.id());
    }

    private void chose(User u, String group, Instant t) {
        jdbc.update("update app_user set free_region_group = ?, free_region_chosen_at = ? where id = ?",
                group, at(t), u.id());
    }

    private ResultActions choose(User u, String group) throws Exception {
        return mvc.perform(put(PATH).header("Authorization", u.auth()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("group", group))));
    }
}
