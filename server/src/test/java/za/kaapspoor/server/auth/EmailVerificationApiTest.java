package za.kaapspoor.server.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig.RecordingMailer;

/**
 * H1: an account registered with a password must prove its email address before it can reach other
 * people (friends, invites, search, public reviews and reports) or upload files. It can still sign in
 * and keep its own hikes.
 */
@SpringBootTest(properties = "kaapspoor.web-base-url=https://site.test")
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class})
@ActiveProfiles("test")
class EmailVerificationApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired RecordingMailer mailer;

    private record User(UUID id, String token) {}

    @BeforeEach
    void clean() {
        clock.reset();
        mailer.sent.clear();
        mailer.failing = false;
        TestData.wipe(jdbc);
    }

    private MvcResult call(String path, Map<String, ?> body) throws Exception {
        return mvc.perform(post("/api/v1/auth/" + path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(body)))
                .andReturn();
    }

    private User register(String email, String name) throws Exception {
        MvcResult r = call("register", Map.of("email", email, "password", "correct-horse", "displayName", name));
        assertThat(r.getResponse().getStatus()).isEqualTo(201);
        UUID id = jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
        return new User(id, json.readTree(r.getResponse().getContentAsString()).get("accessToken").asText());
    }

    private User verified(String email, String name) throws Exception {
        User u = register(email, name);
        jdbc.update("update app_user set email_verified = true, searchable = true where id = ?", u.id());
        return u;
    }

    private JsonNode me(User u) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + u.token()))
                .andReturn().getResponse().getContentAsString());
    }

    private MvcResult authed(User u, MockHttpServletRequestBuilder req) throws Exception {
        return mvc.perform(req.header("Authorization", "Bearer " + u.token())).andReturn();
    }

    private MvcResult postJson(User u, String path, Object body) throws Exception {
        return authed(u, post(path).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    /** Confirms from the link, signed in as {@code u}: only the account that asked for the link can use it. */
    private int confirm(User u, String token) throws Exception {
        return postJson(u, "/api/v1/me/email-verification/confirm", Map.of("token", token)).getResponse().getStatus();
    }

    /** The token in the verification link of the last email sent. */
    private String mailedToken() {
        String text = mailer.sent.get(mailer.sent.size() - 1).text();
        Matcher m = Pattern.compile("https://site\\.test/verify-email#token=([A-Za-z0-9_-]+)").matcher(text);
        assertThat(m.find()).as("a verification link in: %s", text).isTrue();
        return m.group(1);
    }

    @Test
    void registeringEmailsALinkThatVerifiesTheAddressOnce() throws Exception {
        User sam = register("sam@example.com", "Sam");
        assertThat(mailer.sent).hasSize(1);
        assertThat(mailer.sent.get(0).to()).isEqualTo("sam@example.com");
        assertThat(me(sam).get("verified").asBoolean()).isFalse();

        String token = mailedToken();
        assertThat(confirm(sam, token)).isEqualTo(204);
        assertThat(me(sam).get("verified").asBoolean()).isTrue();
        assertThat(confirm(sam, token)).isEqualTo(400);
    }

    @Test
    void onlyTheRegistrantSignedInCanUseTheLink() throws Exception {
        // I1: the mailbox owner who did not register must not verify an account someone else holds the password to.
        User eve = register("victim@example.com", "Eve");
        String token = mailedToken();
        User other = verified("other@example.com", "Other");

        assertThat(mvc.perform(post("/api/v1/me/email-verification/confirm").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("token", token)))).andReturn().getResponse().getStatus())
                .isEqualTo(401);
        assertThat(confirm(other, token)).isEqualTo(400);
        assertThat(me(eve).get("verified").asBoolean()).isFalse();
        // The old open endpoint is gone.
        assertThat(call("email-verification/confirm", Map.of("token", token)).getResponse().getStatus())
                .isIn(401, 404, 405);
        assertThat(me(eve).get("verified").asBoolean()).isFalse();
        assertThat(confirm(eve, token)).isEqualTo(204);
    }

    @Test
    void theEmailDoesNotTellTheReaderToAvoidALinkThatOnlyWorksSignedIn() throws Exception {
        register("sam@example.com", "Sam");
        String text = mailer.sent.get(0).text();
        assertThat(text).contains("sign in").doesNotContain("don't open the link");
    }

    @Test
    void aFailedEmailDoesNotFailRegistration() throws Exception {
        mailer.failing = true;
        User sam = register("sam@example.com", "Sam");
        assertThat(me(sam).get("verified").asBoolean()).isFalse();
    }

    @Test
    void theLinkExpiresAfterADay() throws Exception {
        User sam = register("sam@example.com", "Sam");
        String token = mailedToken();
        clock.advance(24 * 3600 + 1);
        assertThat(confirm(sam, token)).isEqualTo(400);
        assertThat(jdbc.queryForObject("select email_verified from app_user", Boolean.class)).isFalse();
    }

    @Test
    void aNewLinkCanBeAskedForAtMostOnceAMinuteAndNotOnceVerified() throws Exception {
        User sam = register("sam@example.com", "Sam");
        String first = mailedToken();
        assertThat(authed(sam, post("/api/v1/me/email-verification")).getResponse().getStatus()).isEqualTo(204);
        assertThat(mailer.sent).hasSize(1); // within a minute of the first: nothing more is sent
        clock.advance(61);
        assertThat(authed(sam, post("/api/v1/me/email-verification")).getResponse().getStatus()).isEqualTo(204);
        assertThat(mailer.sent).hasSize(2);
        String second = mailedToken();
        assertThat(second).isNotEqualTo(first);
        // The newer link replaces the older one.
        assertThat(confirm(sam, first)).isEqualTo(400);
        assertThat(confirm(sam, second)).isEqualTo(204);

        clock.advance(61);
        assertThat(authed(sam, post("/api/v1/me/email-verification")).getResponse().getStatus()).isEqualTo(204);
        assertThat(mailer.sent).hasSize(2);
    }

    @Test
    void anUnverifiedAccountCannotReachOtherPeople() throws Exception {
        User eve = register("eve@example.com", "Eve Adams");
        User bob = verified("bob@example.com", "Bob Brown");
        jdbc.update("update app_user set searchable = true where id = ?", eve.id());

        assertThat(authed(eve, post("/api/v1/friends/invites")).getResponse().getStatus()).isEqualTo(403);
        assertThat(postJson(eve, "/api/v1/friends/requests", Map.of("userId", bob.id())).getResponse().getStatus())
                .isEqualTo(403);
        assertThat(authed(eve, get("/api/v1/people/search").param("q", "Bob")).getResponse().getStatus())
                .isEqualTo(403);

        String bobsLink = json.readTree(authed(bob, post("/api/v1/friends/invites")).getResponse().getContentAsString())
                .get("token").asText();
        assertThat(postJson(eve, "/api/v1/friends/invites/redeem", Map.of("token", bobsLink)).getResponse().getStatus())
                .isEqualTo(403);

        // Nobody finds her, and a request to her goes nowhere.
        assertThat(authed(bob, get("/api/v1/people/search").param("q", "Eve")).getResponse().getContentAsString())
                .isEqualTo("[]");
        assertThat(postJson(bob, "/api/v1/friends/requests", Map.of("userId", eve.id())).getResponse().getStatus())
                .isEqualTo(404);

        // No file uploads either.
        assertThat(authed(eve, post("/api/v2/routes/" + UUID.randomUUID() + "/upload")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"bytes\":1000}")).getResponse().getStatus())
                .isEqualTo(403);
        assertThat(jdbc.queryForObject("select count(*) from friendship", Integer.class)).isZero();
    }

    @Test
    void anInviteLinkMadeBeforeVerificationWasRequiredStopsWorking() throws Exception {
        User eve = register("eve@example.com", "Eve");
        User bob = verified("bob@example.com", "Bob");
        // A link left over from before this release, when unverified accounts could make them.
        jdbc.update("update app_user set email_verified = true where id = ?", eve.id());
        String link = json.readTree(authed(eve, post("/api/v1/friends/invites")).getResponse().getContentAsString())
                .get("token").asText();
        jdbc.update("update app_user set email_verified = false where id = ?", eve.id());

        assertThat(postJson(bob, "/api/v1/friends/invites/redeem", Map.of("token", link)).getResponse().getStatus())
                .isEqualTo(404);
    }

    @Test
    void anUnverifiedAccountCannotAcceptARequest() throws Exception {
        User eve = register("eve@example.com", "Eve");
        User bob = verified("bob@example.com", "Bob");
        UUID requestId = UUID.randomUUID();
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, ?)",
                requestId, bob.id(), eve.id(), OffsetDateTime.now(ZoneOffset.UTC));
        assertThat(authed(eve, post("/api/v1/friends/requests/" + requestId + "/accept")).getResponse().getStatus())
                .isEqualTo(403);
        assertThat(jdbc.queryForObject("select count(*) from friendship", Integer.class)).isZero();
    }

    @Test
    void verifyingUnlocksFriends() throws Exception {
        User sam = register("sam@example.com", "Sam");
        confirm(sam, mailedToken());
        assertThat(authed(sam, post("/api/v1/friends/invites")).getResponse().getStatus()).isEqualTo(200);
    }
}
