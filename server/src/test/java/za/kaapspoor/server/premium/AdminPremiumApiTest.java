package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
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

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = "kaapspoor.premium.mode=ON")
class AdminPremiumApiTest {

    private static final String ACCOUNTS = "/api/v1/admin/premium/accounts/look-up";
    private static final String GRANTS = "/api/v1/admin/premium/grants";
    private static final String CODES = "/api/v1/admin/premium/tester-codes";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    private PremiumApi api;
    private Instant now;
    private User admin;
    private User hiker;

    @BeforeEach
    void clean() throws Exception {
        clock.reset();
        TestData.wipe(jdbc);
        api = new PremiumApi(mvc, json, jdbc);
        now = clock.instant();
        admin = api.admin();
        hiker = api.user("Thandi");
    }

    private ObjectNode grantBody(UUID user, String reason, Instant endsAt, String note) {
        ObjectNode n = json.createObjectNode();
        n.put("userId", user.toString());
        n.put("reason", reason);
        if (endsAt != null) {
            n.put("endsAt", endsAt.toString());
        }
        if (note != null) {
            n.put("note", note);
        }
        return n;
    }

    private ResultActions give(UUID user, String reason, Instant endsAt, String note) throws Exception {
        return api.postJson(admin, GRANTS, grantBody(user, reason, endsAt, note));
    }

    private ResultActions find(User as, String email) throws Exception {
        return api.postJson(as, ACCOUNTS, json.createObjectNode().put("email", email));
    }

    private ResultActions revoke(String id) throws Exception {
        return mvc.perform(delete(GRANTS + "/" + id).header("Authorization", admin.auth()));
    }

    @Test
    void aNonAdminIs403OnEveryPath() throws Exception {
        find(hiker, hiker.email()).andExpect(status().isForbidden());
        api.postJson(hiker, GRANTS, grantBody(hiker.id(), "OWNER", null, null)).andExpect(status().isForbidden());
        mvc.perform(delete(GRANTS + "/" + UUID.randomUUID()).header("Authorization", hiker.auth()))
                .andExpect(status().isForbidden());
        mvc.perform(get(CODES).header("Authorization", hiker.auth())).andExpect(status().isForbidden());
        api.postJson(hiker, CODES, json.createObjectNode()).andExpect(status().isForbidden());
        mvc.perform(delete(CODES + "/ABCDEFGHJK").header("Authorization", hiker.auth()))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("select count(*) from premium_grant", Integer.class)).isZero();
        assertThat(api.premiumOf(hiker).get("premium").asBoolean()).isFalse();
    }

    @Test
    void signedOutIs401() throws Exception {
        mvc.perform(post(ACCOUNTS).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(json.createObjectNode().put("email", hiker.email()))))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(GRANTS).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(grantBody(hiker.id(), "OWNER", null, null))))
                .andExpect(status().isUnauthorized());
        mvc.perform(delete(GRANTS + "/" + UUID.randomUUID())).andExpect(status().isUnauthorized());
        mvc.perform(get(CODES)).andExpect(status().isUnauthorized());
    }

    @Test
    void findByEmailIgnoresCaseAndSpaces() throws Exception {
        find(admin, "  " + hiker.email().toUpperCase() + " ").andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(hiker.id().toString()))
                .andExpect(jsonPath("$.displayName").value("Thandi"))
                .andExpect(jsonPath("$.email").value(hiker.email()))
                .andExpect(jsonPath("$.foundingTester").value(false))
                .andExpect(jsonPath("$.mode").value("ON"))
                .andExpect(jsonPath("$.entitlement.premium").value(false))
                .andExpect(jsonPath("$.subscriptions").isEmpty())
                .andExpect(jsonPath("$.grants").isEmpty());
    }

    /** Addresses of requests are written to access logs, so no look-up takes a person's email in one. */
    @Test
    void theEmailIsNeverTakenFromTheAddressOfTheRequest() throws Exception {
        for (String path : new String[] {ACCOUNTS, "/api/v1/admin/premium/accounts"}) {
            assertThat(mvc.perform(get(path).param("email", hiker.email()).header("Authorization", admin.auth()))
                    .andReturn().getResponse().getStatus()).as("GET " + path).isIn(404, 405);
        }
        // Nor by POST: only what the body says counts.
        String url = ACCOUNTS + "?email=" + hiker.email();
        assertThat(api.postJson(admin, url, json.createObjectNode()).andReturn().getResponse().getStatus()).isEqualTo(404);
        mvc.perform(post(url).header("Authorization", admin.auth())).andExpect(status().isNotFound());
    }

    @Test
    void anUnknownOrDeletedEmailIs404() throws Exception {
        find(admin, "nobody@premium.example.com").andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("There's no account with that address."));
        find(admin, " ").andExpect(status().isNotFound());
        // A part of an address finds nothing: the match is exact.
        find(admin, hiker.email().substring(1)).andExpect(status().isNotFound());

        mvc.perform(post("/api/v1/me/deletion").header("Authorization", hiker.auth())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"correct-horse\",\"removeContributions\":true}"))
                .andExpect(status().isNoContent());
        find(admin, hiker.email()).andExpect(status().isNotFound());
    }

    @Test
    void aGrantMakesTheAccountPremiumUntilItsDate() throws Exception {
        Instant end = now.plus(Duration.ofDays(14));
        give(hiker.id(), "SUPPORT", end, "Lost a week to our bug").andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").exists())
                .andExpect(jsonPath("$.reason").value("SUPPORT"))
                .andExpect(jsonPath("$.endsAt").value(end.toString()))
                .andExpect(jsonPath("$.note").value("Lost a week to our bug"))
                .andExpect(jsonPath("$.revokedAt").doesNotExist());

        JsonNode n = api.premiumOf(hiker);
        assertThat(n.get("premium").asBoolean()).isTrue();
        assertThat(Instant.parse(n.get("until").asText())).isEqualTo(end);
        assertThat(jdbc.queryForObject("select granted_by from premium_grant", UUID.class)).isEqualTo(admin.id());

        find(admin, hiker.email()).andExpect(jsonPath("$.grants.length()").value(1))
                .andExpect(jsonPath("$.grants[0].reason").value("SUPPORT"))
                .andExpect(jsonPath("$.entitlement.premium").value(true));

        clock.set(end.plusSeconds(1));
        assertThat(api.premiumOf(api.user("Fresh token")).get("premium").asBoolean()).isFalse();
        assertThat(jdbc.queryForObject("select count(*) from premium_grant where user_id = ?", Integer.class, hiker.id()))
                .isEqualTo(1);
    }

    @Test
    void anOpenGrantHasNoUntil() throws Exception {
        give(hiker.id(), "OWNER", null, null).andExpect(status().isCreated())
                .andExpect(jsonPath("$.endsAt").doesNotExist())
                .andExpect(jsonPath("$.note").value(""));
        JsonNode n = api.premiumOf(hiker);
        assertThat(n.get("premium").asBoolean()).isTrue();
        assertThat(n.hasNonNull("until")).isFalse();
    }

    @Test
    void revokingEndsItAtOnce() throws Exception {
        String id = api.read(give(hiker.id(), "OWNER", null, null)).get("id").asText();
        assertThat(api.premiumOf(hiker).get("premium").asBoolean()).isTrue();

        revoke(id).andExpect(status().isNoContent());

        assertThat(api.premiumOf(hiker).get("premium").asBoolean()).isFalse();
        find(admin, hiker.email()).andExpect(jsonPath("$.grants[0].revokedAt").value(now.toString()));
    }

    @Test
    void revokingTwiceIs204() throws Exception {
        String id = api.read(give(hiker.id(), "OWNER", null, null)).get("id").asText();
        revoke(id).andExpect(status().isNoContent());
        clock.advance(600);
        revoke(id).andExpect(status().isNoContent());
        find(admin, hiker.email()).andExpect(jsonPath("$.grants[0].revokedAt").value(now.toString()));

        revoke(UUID.randomUUID().toString()).andExpect(status().isNotFound());
    }

    @Test
    void aPastEndDateIs400() throws Exception {
        give(hiker.id(), "SUPPORT", now.minusSeconds(1), null).andExpect(status().isBadRequest());
        give(hiker.id(), "SUPPORT", now, null).andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("select count(*) from premium_grant", Integer.class)).isZero();
    }

    @Test
    void aTesterReasonIs400() throws Exception {
        give(hiker.id(), "TESTER", null, null).andExpect(status().isBadRequest());
        give(hiker.id(), "FRIEND", null, null).andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("select count(*) from premium_grant", Integer.class)).isZero();
    }

    @Test
    void aLongNoteIs400() throws Exception {
        give(hiker.id(), "SUPPORT", null, "x".repeat(201)).andExpect(status().isBadRequest());
        give(hiker.id(), "SUPPORT", null, "x".repeat(200)).andExpect(status().isCreated());
    }

    @Test
    void aGrantForNobodyIs404() throws Exception {
        give(UUID.randomUUID(), "SUPPORT", null, null).andExpect(status().isNotFound());
        api.postJson(admin, GRANTS, json.createObjectNode()).andExpect(status().isBadRequest());
    }

    @Test
    void theReferenceIsNeverShownWhole() throws Exception {
        String reference = sub(jdbc, hiker.id(), Source.PLAY, SubState.ACTIVE, now.plus(Duration.ofDays(30)));
        String body = find(admin, hiker.email()).andExpect(status().isOk())
                .andExpect(jsonPath("$.subscriptions.length()").value(1))
                .andExpect(jsonPath("$.subscriptions[0].source").value("PLAY"))
                .andExpect(jsonPath("$.subscriptions[0].plan").value("YEARLY"))
                .andExpect(jsonPath("$.subscriptions[0].state").value("ACTIVE"))
                .andExpect(jsonPath("$.subscriptions[0].willRenew").value(true))
                .andExpect(jsonPath("$.subscriptions[0].sandbox").value(false))
                .andExpect(jsonPath("$.subscriptions[0].duplicate").value(false))
                .andExpect(jsonPath("$.subscriptions[0].referenceEnd").value(reference.substring(reference.length() - 6)))
                .andExpect(jsonPath("$.entitlement.source").value("PLAY"))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain(reference);
    }
}
