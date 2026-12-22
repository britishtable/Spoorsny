package za.kaapspoor.server.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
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
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig.RecordingMailer;

/** L3: an access token stops working as soon as its sessions are ended or its account is deleted, not 15 minutes later. */
@SpringBootTest(properties = "kaapspoor.web-base-url=https://site.test")
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class})
@ActiveProfiles("test")
class SessionLivenessApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired RecordingMailer mailer;

    @BeforeEach
    void clean() {
        clock.reset();
        mailer.sent.clear();
        mailer.failing = false;
        TestData.wipe(jdbc);
    }

    private MvcResult call(String path, Map<String, ?> body) throws Exception {
        return mvc.perform(post("/api/v1/auth/" + path).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body))).andReturn();
    }

    private String register() throws Exception {
        MvcResult r = call("register", Map.of("email", "sam@example.com", "password", "the-old-password", "displayName", "Sam"));
        jdbc.update("update app_user set email_verified = true");
        return json.readTree(r.getResponse().getContentAsString()).get("accessToken").asText();
    }

    private int invite(String access) throws Exception {
        return mvc.perform(post("/api/v1/friends/invites").header("Authorization", "Bearer " + access))
                .andReturn().getResponse().getStatus();
    }

    private int me(String access) throws Exception {
        return mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + access)).andReturn().getResponse().getStatus();
    }

    @Test
    void aPasswordResetEndsAccessTokensAtOnce() throws Exception {
        String stolen = register();
        assertThat(invite(stolen)).isEqualTo(200);

        clock.advance(2);
        call("password-reset", Map.of("email", "sam@example.com"));
        Matcher m = Pattern.compile("reset-password#token=([A-Za-z0-9_-]+)").matcher(mailer.sent.get(mailer.sent.size() - 1).text());
        assertThat(m.find()).isTrue();
        assertThat(call("password-reset/confirm", Map.of("token", m.group(1), "password", "a-brand-new-password"))
                .getResponse().getStatus()).isEqualTo(204);

        assertThat(invite(stolen)).isEqualTo(401);
        assertThat(me(stolen)).isEqualTo(401);

        String fresh = json.readTree(call("login", Map.of("email", "sam@example.com", "password", "a-brand-new-password"))
                .getResponse().getContentAsString()).get("accessToken").asText();
        assertThat(invite(fresh)).isEqualTo(200);
    }

    @Test
    void aReusedRefreshTokenEndsTheAccessTokensToo() throws Exception {
        // m5: reuse means the token was stolen; the thief's access token must not live out its 15 minutes.
        MvcResult r = call("register", Map.of("email", "sam@example.com", "password", "the-old-password", "displayName", "Sam"));
        String first = json.readTree(r.getResponse().getContentAsString()).get("refreshToken").asText();
        clock.advance(2);
        String access = json.readTree(call("refresh", Map.of("refreshToken", first)).getResponse().getContentAsString())
                .get("accessToken").asText();
        assertThat(me(access)).isEqualTo(200);

        clock.advance(TokenService.REUSE_GRACE.toSeconds() + 1);
        assertThat(call("refresh", Map.of("refreshToken", first)).getResponse().getStatus()).isEqualTo(401);
        assertThat(me(access)).isEqualTo(401);
    }

    @Test
    void aDeletedAccountsAccessTokenStopsWorking() throws Exception {
        String access = register();
        assertThat(mvc.perform(post("/api/v1/me/deletion").header("Authorization", "Bearer " + access)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("password", "the-old-password", "removeContributions", false))))
                .andReturn().getResponse().getStatus()).isEqualTo(204);
        assertThat(invite(access)).isEqualTo(401);
        assertThat(jdbc.queryForObject("select count(*) from friend_invite", Integer.class)).isZero();
    }
}
