package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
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
import za.kaapspoor.server.web.RateLimits;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = {"kaapspoor.premium.mode=TESTERS", "kaapspoor.rate-limits.enabled=true"})
class TesterCodeApiTest {

    private static final String CODES = "/api/v1/admin/premium/tester-codes";
    private static final String USE = "/api/v1/me/premium/tester-code";
    private static final String GONE = "That code isn't valid any more.";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired TesterCodeService service;
    @Autowired RateLimits limits;

    private PremiumApi api;
    private Instant now;
    private User admin;

    @BeforeEach
    void clean() throws Exception {
        clock.reset();
        limits.forgetAll();
        TestData.wipe(jdbc);
        api = new PremiumApi(mvc, json, jdbc);
        now = clock.instant();
        admin = api.admin();
    }

    private ObjectNode codeBody(String label, Integer maxUses, Instant expiresAt, Instant grantEndsAt) {
        ObjectNode n = json.createObjectNode();
        n.put("label", label);
        n.put("maxUses", maxUses);
        n.put("expiresAt", expiresAt.toString());
        n.put("grantEndsAt", grantEndsAt.toString());
        return n;
    }

    private Instant in(int days) {
        return now.plus(Duration.ofDays(days));
    }

    /** A code for that many people, open for 30 days, giving premium for 60. */
    private String code(int maxUses) throws Exception {
        return api.read(api.postJson(admin, CODES, codeBody("Mountain Club", maxUses, in(30), in(60)))
                .andExpect(status().isCreated())).get("code").asText();
    }

    private ResultActions use(User u, String code) throws Exception {
        return api.postJson(u, USE, Map.of("code", code));
    }

    private JsonNode listed() throws Exception {
        return api.read(mvc.perform(get(CODES).header("Authorization", admin.auth())).andExpect(status().isOk()));
    }

    private int grants(User u) {
        return jdbc.queryForObject("select count(*) from premium_grant where user_id = ?", Integer.class, u.id());
    }

    @Test
    void anAdminMakesACodeAndSeesItListed() throws Exception {
        JsonNode made = api.read(api.postJson(admin, CODES, codeBody("  Mountain Club ", 25, in(30), in(60)))
                .andExpect(status().isCreated()));
        assertThat(made.get("code").asText()).matches("[A-Z2-9]{10}");
        assertThat(made.get("label").asText()).isEqualTo("Mountain Club");
        assertThat(made.get("maxUses").asInt()).isEqualTo(25);
        assertThat(made.get("used").asInt()).isZero();
        assertThat(Instant.parse(made.get("expiresAt").asText())).isEqualTo(in(30));
        assertThat(Instant.parse(made.get("grantEndsAt").asText())).isEqualTo(in(60));

        clock.advance(5);
        String second = api.read(api.postJson(admin, CODES, codeBody("Trail runners", 5, in(30), in(60)))).get("code").asText();

        JsonNode all = listed();
        assertThat(all).hasSize(2);
        assertThat(all.get(0).get("code").asText()).isEqualTo(second);
        assertThat(all.get(1).get("code").asText()).isEqualTo(made.get("code").asText());
        assertThat(all.get(1).get("used").asInt()).isZero();
    }

    @Test
    void aNonAdminIs403() throws Exception {
        User hiker = api.user("Hiker");
        api.postJson(hiker, CODES, codeBody("Mine", 500, in(30), in(60))).andExpect(status().isForbidden());
        mvc.perform(get(CODES).header("Authorization", hiker.auth())).andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("select count(*) from tester_code", Integer.class)).isZero();
    }

    @Test
    void aCodeNeedsALabelACapAndDatesAhead() throws Exception {
        api.postJson(admin, CODES, codeBody(" ", 5, in(30), in(60))).andExpect(status().isBadRequest());
        api.postJson(admin, CODES, codeBody("x".repeat(61), 5, in(30), in(60))).andExpect(status().isBadRequest());
        api.postJson(admin, CODES, codeBody("Club", 0, in(30), in(60))).andExpect(status().isBadRequest());
        api.postJson(admin, CODES, codeBody("Club", 501, in(30), in(60))).andExpect(status().isBadRequest());
        api.postJson(admin, CODES, codeBody("Club", 5, in(-1), in(60))).andExpect(status().isBadRequest());
        api.postJson(admin, CODES, codeBody("Club", 5, in(30), in(-1))).andExpect(status().isBadRequest());
        api.postJson(admin, CODES, json.createObjectNode()).andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("select count(*) from tester_code", Integer.class)).isZero();
        api.postJson(admin, CODES, codeBody("x".repeat(60), 500, in(30), in(60))).andExpect(status().isCreated());
    }

    @Test
    void aCodeHasNoLookalikeCharacters() {
        for (int i = 0; i < 100; i++) {
            String code = service.newCode();
            assertThat(code).hasSize(10).doesNotContain("0", "O", "1", "I", "L").matches("[A-Z2-9]+");
        }
    }

    @Test
    void usingACodeMakesATesterWithPremiumUntilTheGrantEnds() throws Exception {
        String code = code(5);
        User tester = api.user("Tester");

        use(tester, code).andExpect(status().isOk())
                .andExpect(jsonPath("$.premium").value(true))
                .andExpect(jsonPath("$.until").value(in(60).toString()))
                .andExpect(jsonPath("$.foundingTester").value(true))
                .andExpect(jsonPath("$.plan").doesNotExist())
                .andExpect(jsonPath("$.trialAvailable").value(true));

        JsonNode after = api.premiumOf(tester);
        assertThat(after.get("premium").asBoolean()).isTrue();
        assertThat(after.get("foundingTester").asBoolean()).isTrue();
        assertThat(jdbc.queryForObject("select reason from premium_grant where user_id = ?", String.class, tester.id()))
                .isEqualTo("TESTER");
        assertThat(listed().get(0).get("used").asInt()).isEqualTo(1);
    }

    @Test
    void theSameAccountTwiceIsOneUseAndOneGrant() throws Exception {
        String code = code(1);
        User tester = api.user("Tester");
        use(tester, code).andExpect(status().isOk());
        // The code is now full, and is then closed: the person who used it is still answered 200.
        use(tester, code).andExpect(status().isOk()).andExpect(jsonPath("$.premium").value(true));
        mvc.perform(delete(CODES + "/" + code).header("Authorization", admin.auth())).andExpect(status().isNoContent());
        use(tester, code).andExpect(status().isOk());

        assertThat(grants(tester)).isEqualTo(1);
        assertThat(listed().get(0).get("used").asInt()).isEqualTo(1);
    }

    @Test
    void lowerCaseSpacesAndHyphensAreAccepted() throws Exception {
        String code = code(5);
        String typed = " " + code.substring(0, 5).toLowerCase() + " - " + code.substring(5).toLowerCase() + " ";
        use(api.user("Tester"), typed).andExpect(status().isOk()).andExpect(jsonPath("$.premium").value(true));
    }

    @Test
    void aFullCodeIs404() throws Exception {
        String code = code(1);
        use(api.user("First"), code).andExpect(status().isOk());
        User late = api.user("Late");
        use(late, code).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(GONE));

        assertThat(api.premiumOf(late).get("premium").asBoolean()).isFalse();
        assertThat(api.premiumOf(late).get("foundingTester").asBoolean()).isFalse();
        assertThat(grants(late)).isZero();
    }

    @Test
    void twoPeopleAtOnceOnTheLastPlace() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 5; round++) {
                limits.forgetAll(); // ten accounts from one address is past the limit on registering
                String code = code(1);
                User a = api.user("A");
                User b = api.user("B");
                CountDownLatch go = new CountDownLatch(1);
                Callable<Integer> asA = () -> {
                    go.await();
                    return use(a, code).andReturn().getResponse().getStatus();
                };
                Callable<Integer> asB = () -> {
                    go.await();
                    return use(b, code).andReturn().getResponse().getStatus();
                };
                Future<Integer> first = pool.submit(asA);
                Future<Integer> second = pool.submit(asB);
                go.countDown();

                assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder(200, 404);
                assertThat(jdbc.queryForObject("select count(*) from tester_code_use where code = ?", Integer.class, code))
                        .isEqualTo(1);
                assertThat(grants(a) + grants(b)).isEqualTo(1);
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void anExpiredCodeIs404() throws Exception {
        String code = code(5);
        clock.set(in(30));
        // Tokens last 15 minutes, so this account is made after the clock moved.
        use(api.user("Late"), code).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(GONE));
    }

    @Test
    void anUnknownCodeIs404() throws Exception {
        User u = api.user("Guesser");
        use(u, "ABCDEFGHJK").andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(GONE));
        use(u, "").andExpect(status().isNotFound());
        use(u, "x".repeat(300)).andExpect(status().isNotFound());
        use(u, "'; drop table tester_code; --").andExpect(status().isNotFound());
        mvc.perform(post(USE).header("Authorization", u.auth()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isNotFound());
        mvc.perform(post(USE).contentType(MediaType.APPLICATION_JSON).content("{\"code\":\"ABCDEFGHJK\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void unknownExpiredAndFullAnswerTheSame() throws Exception {
        String full = code(1);
        use(api.user("First"), full).andExpect(status().isOk());
        String closed = code(5);
        mvc.perform(delete(CODES + "/" + closed).header("Authorization", admin.auth())).andExpect(status().isNoContent());
        User u = api.user("Prober");

        MvcResult unknown = use(u, "ABCDEFGHJK").andReturn();
        MvcResult expired = use(u, closed).andReturn();
        MvcResult taken = use(u, full).andReturn();

        assertThat(unknown.getResponse().getStatus()).isEqualTo(404);
        assertThat(expired.getResponse().getContentAsString()).isEqualTo(unknown.getResponse().getContentAsString());
        assertThat(taken.getResponse().getContentAsString()).isEqualTo(unknown.getResponse().getContentAsString());
        assertThat(expired.getResponse().getStatus()).isEqualTo(404);
        assertThat(taken.getResponse().getStatus()).isEqualTo(404);
    }

    @Test
    void closingACodeStopsNewUsesAndKeepsOldOnes() throws Exception {
        String code = code(5);
        User early = api.user("Early");
        use(early, code).andExpect(status().isOk());

        mvc.perform(delete(CODES + "/" + code).header("Authorization", admin.auth())).andExpect(status().isNoContent());
        mvc.perform(delete(CODES + "/" + code).header("Authorization", admin.auth())).andExpect(status().isNoContent());
        mvc.perform(delete(CODES + "/NOSUCHCODE").header("Authorization", admin.auth())).andExpect(status().isNotFound());

        use(api.user("Late"), code).andExpect(status().isNotFound());
        assertThat(api.premiumOf(early).get("premium").asBoolean()).isTrue();
        assertThat(Instant.parse(listed().get(0).get("expiresAt").asText())).isEqualTo(now);
        assertThat(Instant.parse(listed().get(0).get("grantEndsAt").asText())).isEqualTo(in(60));
    }

    @Test
    void elevenTriesInAnHourIs429() throws Exception {
        User u = api.user("Guesser");
        for (int i = 0; i < 10; i++) {
            use(u, "WRONGCODE" + i).andExpect(status().isNotFound());
        }
        use(u, "WRONGCODE2").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.detail").value("Too many tries. Try again in an hour."));
        // A right code is refused too while over the limit, and someone else is not held up.
        String code = code(5);
        use(u, code).andExpect(status().isTooManyRequests());
        use(api.user("Other"), code).andExpect(status().isOk());
    }

    @Test
    void askingLookingUpAndExportingAreLimitedPerAccount() throws Exception {
        User u = api.user("Asker");
        String[][] limited = {
            {"/api/v1/me/premium", "PREMIUM_READ_ACCOUNT"}, {"/api/v1/me/premium/record", "PREMIUM_RECORD_ACCOUNT"}};
        for (String[] l : limited) {
            for (int i = 0; i < RateLimits.Limit.valueOf(l[1]).max(); i++) {
                mvc.perform(get(l[0]).header("Authorization", u.auth())).andExpect(status().isOk());
            }
            mvc.perform(get(l[0]).header("Authorization", u.auth())).andExpect(status().isTooManyRequests());
        }
        // One count for everything an admin does, so that a list of addresses can't be tried one after another.
        ObjectNode who = json.createObjectNode().put("email", u.email());
        for (int i = 0; i < RateLimits.Limit.PREMIUM_ADMIN_ACCOUNT.max(); i++) {
            api.postJson(admin, "/api/v1/admin/premium/accounts/look-up", who).andExpect(status().isOk());
        }
        api.postJson(admin, "/api/v1/admin/premium/accounts/look-up", who).andExpect(status().isTooManyRequests());
        mvc.perform(get(CODES).header("Authorization", admin.auth())).andExpect(status().isTooManyRequests());
    }

    @Test
    void afterTheGrantEndsTheyAreFreeButStillATester() throws Exception {
        String code = code(5);
        User tester = api.user("Tester");
        use(tester, code).andExpect(status().isOk());

        clock.set(in(60).plusSeconds(1));
        // The first token has run out with the clock; the same person signs in again.
        String body = mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", tester.email(), "password", "correct-horse"))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        User again = new User(tester.id(), tester.email(), json.readTree(body).get("accessToken").asText());

        JsonNode n = api.premiumOf(again);
        assertThat(n.get("premium").asBoolean()).isFalse();
        assertThat(n.get("foundingTester").asBoolean()).isTrue();
    }

    @Test
    void canBuyFollowsTheMode() throws Exception {
        User ordinary = api.user("Ordinary");
        User tester = api.user("Tester");
        use(tester, code(5)).andExpect(status().isOk());

        assertThat(api.premiumOf(ordinary).get("canBuy").asBoolean()).isFalse();
        assertThat(api.premiumOf(tester).get("canBuy").asBoolean()).isTrue();
        assertThat(api.premiumOf(admin).get("canBuy").asBoolean()).isTrue();
    }
}
