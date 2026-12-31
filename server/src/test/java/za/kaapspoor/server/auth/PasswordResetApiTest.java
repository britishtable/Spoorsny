package za.kaapspoor.server.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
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
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.mail.RecordingMailerConfig.RecordingMailer;

@SpringBootTest(properties = "kaapspoor.web-base-url=https://site.test")
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class PasswordResetApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired RecordingMailer mailer;
    @Autowired InMemoryMediaStore store;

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
        mailer.sent.clear(); // the verification email; these tests count reset emails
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

    private UUID idOf(String email) {
        return jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
    }

    /** Someone else's verified account, and everything a pre-registering attacker would build around sam's. */
    private UUID buildFriendsAround(UUID sam) {
        UUID mallory = UUID.randomUUID();
        UUID carol = UUID.randomUUID();
        for (UUID id : new UUID[] {mallory, carol}) {
            jdbc.update("insert into app_user (id, email, email_verified, display_name, created_at) values (?, ?, true, 'X', now())",
                    id, id + "@example.com");
        }
        jdbc.update("update app_user set searchable = true where id = ?", sam);
        jdbc.update("insert into friendship (user_a, user_b, created_at) values (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now())",
                sam, mallory, sam, mallory);
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, now())",
                UUID.randomUUID(), sam, carol);
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, now())",
                UUID.randomUUID(), carol, sam);
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", sam, carol);
        jdbc.update("insert into friend_invite (id, user_id, token_hash, expires_at, created_at)"
                + " values (?, ?, ?, now() + interval '7 days', now())", UUID.randomUUID(), sam, new byte[] {1, 2, 3});
        // Carol's own invite link is hers, and stays.
        jdbc.update("insert into friend_invite (id, user_id, token_hash, expires_at, created_at)"
                + " values (?, ?, ?, now() + interval '7 days', now())", UUID.randomUUID(), carol, new byte[] {4, 5, 6});
        return mallory;
    }

    /** A hike with a review and a line with its stored file, a report, an answer and a route note, as the registrant might leave them. */
    private String plantHikeAndReport(UUID user) {
        jdbc.update("insert into route (id, title, area, graded, updated_at) values ('claim-r', 'R', '{Cape Town}', true, now())"
                + " on conflict (id) do nothing");
        UUID hike = UUID.randomUUID(), file = UUID.randomUUID(), report = UUID.randomUUID();
        jdbc.update("insert into hike (id, user_id, route_id, visibility, notes_visibility, client_updated_at, revision,"
                + " received_at, review_note, file_id, file_bytes, line) values (?, ?, 'claim-r', 'PUBLIC', 'PRIVATE', now(), 1, now(), 'lovely',"
                + " ?, 100, ST_GeogFromText('MULTILINESTRING((18.4 -33.95, 18.45 -33.95))'))", hike, user, file);
        jdbc.update("insert into own_route (id, user_id, name, source, added_at, distance_m, file_bytes, client_updated_at,"
                + " revision, received_at) values (?, ?, 'T', 'IMPORTED', now(), 1000, 100, now(), 1, now())", UUID.randomUUID(), user);
        jdbc.update("insert into report (id, user_id, route_id, hike_id, category, observed_at, received_at)"
                + " values (?, ?, 'claim-r', ?, 'FIRE', now(), now())", report, user, hike);
        jdbc.update("insert into report_confirmation (report_id, user_id, answer, answered_at) values (?, ?, 'GONE', now())",
                report, user);
        jdbc.update("insert into route_note (user_id, route_id, notes, client_updated_at, revision, received_at)"
                + " values (?, 'claim-r', 'park at the gate', now(), 1, now())", user);
        String key = "tracks/" + user + "/" + file + ".json.gz";
        store.put(key, 100, clock.instant());
        return key;
    }

    /** A photo on a hike of the registrant's, with both its files, and a tombstone beside it (rows point at the hike). */
    private List<String> plantPhotos(UUID user) {
        UUID hike = jdbc.queryForObject("select id from hike where user_id = ? limit 1", UUID.class, user);
        UUID live = UUID.randomUUID(), gone = UUID.randomUUID();
        jdbc.update("insert into photo (id, user_id, hike_id, width, height, full_bytes, thumb_bytes, client_updated_at,"
                + " revision, received_at) values (?, ?, ?, 4, 3, 100, 10, now(), 1, now())", live, user, hike);
        jdbc.update("insert into photo (id, user_id, hike_id, width, height, full_bytes, thumb_bytes, client_updated_at,"
                + " deleted_at, revision, received_at) values (?, ?, ?, 4, 3, 0, 0, now(), now(), 2, now())", gone, user, hike);
        List<String> keys = List.of("photos/" + user + "/" + live + "/full", "photos/" + user + "/" + live + "/thumb");
        for (String k : keys) {
            store.put(k, 100, clock.instant());
        }
        return keys;
    }

    private int count(String sql, UUID user) {
        return jdbc.queryForObject(sql, Integer.class, user);
    }

    @Test
    void resettingANeverVerifiedAccountDropsEverythingItsRegistrantBuilt() throws Exception {
        register("sam@example.com");
        UUID sam = idOf("sam@example.com");
        buildFriendsAround(sam);
        String lineFile = plantHikeAndReport(sam);
        List<String> photoFiles = plantPhotos(sam);
        jdbc.update("update app_user set display_name = 'Something Rude', default_hike_visibility = 'PUBLIC' where id = ?", sam);

        status("password-reset", Map.of("email", "sam@example.com"));
        assertThat(status("password-reset/confirm", Map.of("token", mailedToken(), "password", "a-brand-new-password")))
                .isEqualTo(204);

        // Hikes, routes to follow and their files, and reports made before the address was proven go too.
        assertThat(count("select count(*) from hike where user_id = ?", sam)).isZero();
        assertThat(count("select count(*) from own_route where user_id = ?", sam)).isZero();
        assertThat(count("select count(*) from report where user_id = ?", sam)).isZero();
        assertThat(count("select count(*) from report_confirmation where user_id = ?", sam)).isZero();
        assertThat(store.keys()).doesNotContain(lineFile);
        // The registrant's planning notes are not left for the owner to find.
        assertThat(count("select count(*) from route_note where user_id = ?", sam)).isZero();
        // Photos go with their hikes, tombstones too, and their files after.
        assertThat(count("select count(*) from photo where user_id = ?", sam)).isZero();
        assertThat(store.keys()).doesNotContainAnyElementsOf(photoFiles);

        assertThat(count("select count(*) from friendship where ? in (user_a, user_b)", sam)).isZero();
        assertThat(count("select count(*) from friend_request where ? in (from_user, to_user)", sam)).isZero();
        assertThat(count("select count(*) from user_block where blocker = ?", sam)).isZero();
        assertThat(count("select count(*) from friend_invite where user_id = ?", sam)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from friend_invite", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select searchable from app_user where id = ?", Boolean.class, sam)).isFalse();
        // I2: the registrant's settings and name don't carry over to the owner.
        assertThat(jdbc.queryForObject("select default_hike_visibility from app_user where id = ?", String.class, sam))
                .isEqualTo("FRIENDS");
        assertThat(jdbc.queryForObject("select display_name from app_user where id = ?", String.class, sam))
                .isEqualTo("Hiker");
    }

    @Test
    void resettingAVerifiedAccountKeepsItsFriendsButEndsItsInviteLinks() throws Exception {
        register("sam@example.com");
        UUID sam = idOf("sam@example.com");
        jdbc.update("update app_user set email_verified = true where id = ?", sam);
        buildFriendsAround(sam);
        String lineFile = plantHikeAndReport(sam);
        jdbc.update("update app_user set default_hike_visibility = 'PUBLIC' where id = ?", sam);

        status("password-reset", Map.of("email", "sam@example.com"));
        status("password-reset/confirm", Map.of("token", mailedToken(), "password", "a-brand-new-password"));

        assertThat(count("select count(*) from friendship where ? in (user_a, user_b)", sam)).isEqualTo(1);
        assertThat(count("select count(*) from user_block where blocker = ?", sam)).isEqualTo(1);
        assertThat(count("select count(*) from friend_invite where user_id = ?", sam)).isZero();
        assertThat(jdbc.queryForObject("select searchable from app_user where id = ?", Boolean.class, sam)).isTrue();
        assertThat(count("select count(*) from hike where user_id = ?", sam)).isEqualTo(1);
        assertThat(count("select count(*) from own_route where user_id = ?", sam)).isEqualTo(1);
        assertThat(count("select count(*) from route_note where user_id = ?", sam)).isEqualTo(1);
        assertThat(store.keys()).contains(lineFile);
        assertThat(jdbc.queryForObject("select default_hike_visibility from app_user where id = ?", String.class, sam))
                .isEqualTo("PUBLIC");
    }
}
