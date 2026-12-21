package za.kaapspoor.server.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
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

@SpringBootTest(properties = "kaapspoor.web-base-url=https://site.test")
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class})
@ActiveProfiles("test")
class PasswordResetApiTest {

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
        return mvc.perform(post("/api/v1/auth/" + path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(body)))
                .andReturn();
    }

    private int status(String path, Map<String, ?> body) throws Exception {
        return call(path, body).getResponse().getStatus();
    }

    private JsonNode register(String email) throws Exception {
        MvcResult r = call("register", Map.of("email", email, "password", "the-old-password", "displayName", "Sam"));
        assertThat(r.getResponse().getStatus()).isEqualTo(201);
        return json.readTree(r.getResponse().getContentAsString());
    }

    private int login(String email, String password) throws Exception {
        return status("login", Map.of("email", email, "password", password));
    }

    /** The token in the link of the last email sent. */
    private String mailedToken() {
        String text = mailer.sent.get(mailer.sent.size() - 1).text();
        Matcher m = Pattern.compile("https://site\\.test/reset-password#token=([A-Za-z0-9_-]+)").matcher(text);
        assertThat(m.find()).as("a reset link in: %s", text).isTrue();
        return m.group(1);
    }

    @Test
    void theLinkInTheEmailSetsANewPasswordAndSignsEveryDeviceOut() throws Exception {
        JsonNode before = register("sam@example.com");
        assertThat(status("password-reset", Map.of("email", " Sam@Example.com "))).isEqualTo(204);
        assertThat(mailer.sent).hasSize(1);
        assertThat(mailer.sent.get(0).to()).isEqualTo("sam@example.com");
        assertThat(mailer.sent.get(0).text()).contains("1 hour");

        assertThat(status("password-reset/confirm", Map.of("token", mailedToken(), "password", "a-brand-new-password")))
                .isEqualTo(204);
        assertThat(login("sam@example.com", "a-brand-new-password")).isEqualTo(200);
        assertThat(login("sam@example.com", "the-old-password")).isEqualTo(401);
        assertThat(status("refresh", Map.of("refreshToken", before.get("refreshToken").asText()))).isEqualTo(401);
    }

    @Test
    void anUnknownAddressGetsTheSameAnswerAndNoEmail() throws Exception {
        assertThat(status("password-reset", Map.of("email", "nobody@example.com"))).isEqualTo(204);
        assertThat(mailer.sent).isEmpty();
    }

    @Test
    void aLinkWorksOnce() throws Exception {
        register("sam@example.com");
        status("password-reset", Map.of("email", "sam@example.com"));
        String token = mailedToken();
        assertThat(status("password-reset/confirm", Map.of("token", token, "password", "a-brand-new-password"))).isEqualTo(204);
        MvcResult again = call("password-reset/confirm", Map.of("token", token, "password", "another-new-password"));
        assertThat(again.getResponse().getStatus()).isEqualTo(400);
        assertThat(json.readTree(again.getResponse().getContentAsString()).get("detail").asText())
                .contains("expired or was already used");
        assertThat(login("sam@example.com", "a-brand-new-password")).isEqualTo(200);
    }

    @Test
    void aLinkExpiresAfterAnHour() throws Exception {
        register("sam@example.com");
        status("password-reset", Map.of("email", "sam@example.com"));
        String token = mailedToken();
        clock.advance(3601);
        assertThat(status("password-reset/confirm", Map.of("token", token, "password", "a-brand-new-password"))).isEqualTo(400);
        assertThat(login("sam@example.com", "the-old-password")).isEqualTo(200);
    }

    @Test
    void aMadeUpTokenAndAShortPasswordAreRefused() throws Exception {
        register("sam@example.com");
        status("password-reset", Map.of("email", "sam@example.com"));
        assertThat(status("password-reset/confirm", Map.of("token", "made-up", "password", "a-brand-new-password"))).isEqualTo(400);
        assertThat(status("password-reset/confirm", Map.of("token", mailedToken(), "password", "short"))).isEqualTo(400);
        // The short password did not spend the link.
        assertThat(status("password-reset/confirm", Map.of("token", mailedToken(), "password", "a-brand-new-password"))).isEqualTo(204);
    }

    @Test
    void aNewerLinkReplacesAnOlderOne() throws Exception {
        register("sam@example.com");
        status("password-reset", Map.of("email", "sam@example.com"));
        String first = mailedToken();
        clock.advance(120);
        status("password-reset", Map.of("email", "sam@example.com"));
        String second = mailedToken();
        assertThat(second).isNotEqualTo(first);
        assertThat(status("password-reset/confirm", Map.of("token", first, "password", "a-brand-new-password"))).isEqualTo(400);
        assertThat(status("password-reset/confirm", Map.of("token", second, "password", "a-brand-new-password"))).isEqualTo(204);
    }

    @Test
    void askingAgainWithinAMinuteSendsNothingMore() throws Exception {
        register("sam@example.com");
        status("password-reset", Map.of("email", "sam@example.com"));
        clock.advance(20);
        assertThat(status("password-reset", Map.of("email", "sam@example.com"))).isEqualTo(204);
        assertThat(mailer.sent).hasSize(1);
        // The first link still works.
        assertThat(status("password-reset/confirm", Map.of("token", mailedToken(), "password", "a-brand-new-password"))).isEqualTo(204);
    }

    @Test
    void aFailedSendStillAnswersTheSameAndLeavesNoLinkBehind() throws Exception {
        register("sam@example.com");
        mailer.failing = true;
        assertThat(status("password-reset", Map.of("email", "sam@example.com"))).isEqualTo(204);
        assertThat(jdbc.queryForObject("select count(*) from password_reset", Integer.class)).isZero();
        // So asking again straight away is not held back by the one-minute rule.
        mailer.failing = false;
        status("password-reset", Map.of("email", "sam@example.com"));
        assertThat(mailer.sent).hasSize(1);
    }

    @Test
    void aDeletedAccountGetsNoEmail() throws Exception {
        register("sam@example.com");
        jdbc.update("update app_user set deleted_at = now()");
        assertThat(status("password-reset", Map.of("email", "sam@example.com"))).isEqualTo(204);
        assertThat(mailer.sent).isEmpty();
    }

    @Test
    void theTokenIsNotKeptInTheClear() throws Exception {
        register("sam@example.com");
        status("password-reset", Map.of("email", "sam@example.com"));
        String token = mailedToken();
        String row = jdbc.queryForObject("select encode(token_hash, 'escape') from password_reset", String.class);
        assertThat(row).doesNotContain(token);
    }
}
