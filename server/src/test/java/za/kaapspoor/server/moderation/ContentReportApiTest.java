package za.kaapspoor.server.moderation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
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
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig.RecordingMailer;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class,
        za.kaapspoor.server.media.InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class ContentReportApiTest {

    private static final String NOT_FOUND = "We couldn't find that.";
    private static final ZoneId SA = ZoneId.of("Africa/Johannesburg");

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired RecordingMailer mailer;
    @Autowired za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore store;

    private final AtomicInteger counter = new AtomicInteger();

    @BeforeEach
    void clean() {
        clock.reset();
        mailer.sent.clear();
        mailer.failing = false;
        TestData.wipe(jdbc);
        jdbc.update("delete from route where id = 'g'");
        jdbc.update("insert into route (id, title, area, graded, updated_at)"
                + " values ('g', 'Graded', '{Cape Town}', true, now())");
    }

    private record User(UUID id, String email, String token) {}

    private User user(String name) throws Exception {
        String email = "u" + counter.incrementAndGet() + "@example.com";
        String body = mvc.perform(post("/api/v1/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", name))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        UUID id = jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
        jdbc.update("update app_user set email_verified = true, searchable = true where id = ?", id);
        mailer.sent.removeIf(m -> m.to().equals(email)); // the verification email; these tests count report emails
        return new User(id, email, json.readTree(body).get("accessToken").asText());
    }

    private User admin() throws Exception {
        User u = user("Ada Moderates");
        jdbc.update("update app_user set role = 'ADMIN' where id = ?", u.id());
        String body = mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", u.email(), "password", "correct-horse"))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return new User(u.id(), u.email(), json.readTree(body).get("accessToken").asText());
    }

    private static String auth(User u) {
        return "Bearer " + u.token();
    }

    /** A public hike with a review note, written now. Returns the hike id. */
    private UUID review(User owner, String note) throws Exception {
        UUID id = UUID.randomUUID();
        ObjectNode n = json.createObjectNode();
        n.put("routeId", "g");
        n.put("date", "2026-01-01");
        n.put("notes", "n");
        n.put("visibility", "PUBLIC");
        n.put("notesVisibility", "PRIVATE");
        n.putNull("plan");
        n.putNull("startedAt");
        n.putNull("finishedAt");
        n.put("updatedAt", clock.instant().toString());
        n.put("deleted", false);
        n.set("review", json.createObjectNode().put("note", note));
        mvc.perform(put("/api/v1/hikes/" + id).header("Authorization", auth(owner))
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(n)))
                .andExpect(status().isOk());
        clock.advance(1);
        return id;
    }

    private UUID plainHike(User owner) throws Exception {
        UUID id = UUID.randomUUID();
        ObjectNode n = json.createObjectNode();
        n.put("routeId", "g");
        n.put("date", "2026-01-01");
        n.put("notes", "n");
        n.put("visibility", "PUBLIC");
        n.put("notesVisibility", "PRIVATE");
        n.putNull("plan");
        n.putNull("startedAt");
        n.putNull("finishedAt");
        n.put("updatedAt", clock.instant().toString());
        n.put("deleted", false);
        n.putNull("review");
        mvc.perform(put("/api/v1/hikes/" + id).header("Authorization", auth(owner))
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(n)))
                .andExpect(status().isOk());
        return id;
    }

    private ResultActions report(User who, String type, UUID target, String reason, String note) throws Exception {
        ObjectNode n = json.createObjectNode();
        n.put("targetType", type);
        n.put("targetId", target.toString());
        n.put("reason", reason);
        if (note != null) n.put("note", note);
        return mvc.perform(post("/api/v1/content-reports").header("Authorization", auth(who))
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(n)));
    }

    /** The reviews as seen on the next South African day, so nothing is held back for being fresh. */
    private JsonNode reviews(User viewerOrNull) throws Exception {
        Instant saved = clock.instant();
        clock.set(saved.atZone(SA).toLocalDate().plusDays(1).atStartOfDay(SA).toInstant().plusSeconds(1));
        try {
            var req = get("/api/v1/routes/g/reviews");
            if (viewerOrNull != null) req = req.header("Authorization", auth(viewerOrNull));
            return json.readTree(mvc.perform(req).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        } finally {
            clock.set(saved);
        }
    }

    private List<String> notes(JsonNode r) {
        List<String> out = new ArrayList<>();
        r.get("reviews").forEach(n -> out.add(n.get("note").asText()));
        return out;
    }

    private JsonNode adminList(User admin, String query) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/admin/content-reports" + query).header("Authorization", auth(admin)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private String reportIdAbout(UUID target, User reporter) {
        return jdbc.queryForObject("select id from content_report where target_id = ? and reporter_id = ?",
                String.class, target, reporter.id());
    }

    private ResultActions adminPost(User admin, String id, String action) throws Exception {
        return mvc.perform(post("/api/v1/admin/content-reports/" + id + "/" + action).header("Authorization", auth(admin)));
    }

    private int count(String table) {
        return jdbc.queryForObject("select count(*) from " + table, Integer.class);
    }

    @Test
    void reportAPersonStoresAndEmails() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        report(a, "USER", b.id(), "ABUSE", "Rude to me on the trail").andExpect(status().isNoContent());
        assertEquals(1, count("content_report"));
        assertEquals(1, mailer.sent.size());
        var mail = mailer.sent.get(0);
        assertEquals("developer@studenttrove.co.za", mail.to());
        assertEquals("Spoorsny report: ABUSE (USER)", mail.subject());
        assertTrue(mail.text().contains("Rude to me on the trail"));
        assertTrue(mail.text().contains("Bobby") && mail.text().contains(b.id().toString()));
        assertTrue(mail.text().contains("Annie"));
        assertFalse(mail.text().contains(a.email()) || mail.text().contains(b.email()));
        assertEquals(b.id(), jdbc.queryForObject("select target_user_id from content_report", UUID.class));
    }

    @Test
    void reportAReviewHidesItFromTheReporterOnly() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        UUID hike = review(b, "Bobby's view");
        review(c, "Cathy's view");
        assertEquals(2, reviews(a).get("reviews").size());
        assertTrue(reviews(null).get("reviews").get(0).has("reviewId"));

        report(a, "HIKE", hike, "SPAM", null).andExpect(status().isNoContent());
        assertEquals(List.of("Cathy's view"), notes(reviews(a)));
        assertEquals(2, reviews(a).get("people").asInt());
        assertEquals(2, reviews(c).get("reviews").size());
        assertEquals(2, reviews(null).get("reviews").size());
        assertEquals(b.id(), jdbc.queryForObject("select target_user_id from content_report", UUID.class));
        assertEquals("Spoorsny report: SPAM (HIKE)", mailer.sent.get(0).subject());
    }

    @Test
    void repeatReportIsOneRowAndOneEmail() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        report(a, "USER", b.id(), "ABUSE", "x").andExpect(status().isNoContent());
        report(a, "USER", b.id(), "SPAM", "y").andExpect(status().isNoContent());
        assertEquals(1, count("content_report"));
        assertEquals(1, mailer.sent.size());
    }

    @Test
    void ownContentAndMissingTargetsAre404() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        UUID mine = review(a, "mine");
        report(a, "USER", a.id(), "ABUSE", null).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value(NOT_FOUND));
        report(a, "HIKE", mine, "ABUSE", null).andExpect(status().isNotFound());
        report(a, "USER", UUID.randomUUID(), "ABUSE", null).andExpect(status().isNotFound());
        report(a, "HIKE", UUID.randomUUID(), "ABUSE", null).andExpect(status().isNotFound());
        jdbc.update("update app_user set deleted_at = now() where id = ?", b.id());
        report(a, "USER", b.id(), "ABUSE", null).andExpect(status().isNotFound());
        User c = user("Cathy");
        UUID gone = review(c, "gone");
        jdbc.update("update hike set deleted_at = now() where id = ?", gone);
        report(a, "HIKE", gone, "ABUSE", null).andExpect(status().isNotFound());
        assertEquals(0, count("content_report"));
        assertTrue(mailer.sent.isEmpty());
    }

    @Test
    void hikeWithoutAReviewIs404() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        report(a, "HIKE", plainHike(b), "ABUSE", null).andExpect(status().isNotFound());
    }

    private final za.kaapspoor.server.hike.ShareFixtures share() {
        return new za.kaapspoor.server.hike.ShareFixtures(jdbc);
    }

    private void befriend(User a, User b) {
        share().befriend(a.id(), b.id());
    }

    private JsonNode sharedHike(User viewer, UUID hike) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/hikes/" + hike + "/shared").header("Authorization", auth(viewer)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private JsonNode friendsHikes(User viewer) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/friends/hikes").header("Authorization", auth(viewer)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("hikes");
    }

    @Test
    void reportAFriendsHikeWithNoReviewStoresAndEmails() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        befriend(a, b);
        UUID hike = share().hike(b.id(), "FRIENDS", null);
        report(a, "HIKE", hike, "LOCATION", "This shows where I live").andExpect(status().isNoContent());
        assertEquals(1, count("content_report"));
        assertEquals(b.id(), jdbc.queryForObject("select target_user_id from content_report", UUID.class));
        assertEquals(1, mailer.sent.size());
        assertEquals("Spoorsny report: LOCATION (HIKE)", mailer.sent.get(0).subject());
        assertTrue(mailer.sent.get(0).text().contains("This shows where I live"));
        // Asking again is the same quiet answer, and one row.
        report(a, "HIKE", hike, "LOCATION", null).andExpect(status().isNoContent());
        assertEquals(1, count("content_report"));
    }

    @Test
    void aReportedHikeIsGoneForItsReporterAndNobodyElse() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        befriend(a, b);
        befriend(c, b);
        UUID hike = share().hike(b.id(), "FRIENDS", null);
        assertEquals(1, friendsHikes(a).size());
        report(a, "HIKE", hike, "SPAM", null).andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/hikes/" + hike + "/shared").header("Authorization", auth(a)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value("We couldn't find that hike."));
        assertEquals(0, friendsHikes(a).size());
        assertEquals(1, friendsHikes(c).size());
        sharedHike(c, hike);
        sharedHike(b, hike);
    }

    @Test
    void reportAHikeICannotSeeIs404() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        UUID friendsOnly = share().hike(b.id(), "FRIENDS", null);
        UUID justMe = share().hike(b.id(), "PRIVATE", null);
        UUID unfinished = share().hike(b.id(), "PUBLIC", null, null);
        for (UUID hike : List.of(friendsOnly, justMe, unfinished)) {
            report(a, "HIKE", hike, "ABUSE", null).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.detail").value(NOT_FOUND));
        }
        UUID photo = share().photo(b.id(), friendsOnly, null, 60);
        report(a, "PHOTO", photo, "PHOTO", null).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value(NOT_FOUND));
        report(a, "PHOTO", UUID.randomUUID(), "PHOTO", null).andExpect(status().isNotFound());
        // Blocked either way, an Everyone hike and its photos can't be reported either: nothing says they exist.
        UUID everyone = share().hike(b.id(), "PUBLIC", null);
        UUID onEveryone = share().photo(b.id(), everyone, null, 60);
        share().block(b.id(), a.id());
        report(a, "HIKE", everyone, "ABUSE", null).andExpect(status().isNotFound());
        report(a, "PHOTO", onEveryone, "PHOTO", null).andExpect(status().isNotFound());
        assertEquals(0, count("content_report"));
        assertTrue(mailer.sent.isEmpty());
    }

    @Test
    void reportMyOwnPhotoIs404() throws Exception {
        User a = user("Annie");
        UUID hike = share().hike(a.id(), "PUBLIC", null);
        UUID photo = share().photo(a.id(), hike, null, 60);
        report(a, "PHOTO", photo, "PHOTO", null).andExpect(status().isNotFound());
        report(a, "HIKE", hike, "SPAM", null).andExpect(status().isNotFound());
        assertEquals(0, count("content_report"));
    }

    @Test
    void reportAPhotoHidesItFromTheReporterOnly() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        befriend(a, b);
        befriend(c, b);
        UUID hike = share().hike(b.id(), "FRIENDS", null);
        UUID bad = share().photo(b.id(), hike, null, 600);
        share().photo(b.id(), hike, null, 500);
        assertEquals(2, sharedHike(a, hike).get("photos").size());
        report(a, "PHOTO", bad, "PHOTO", "Not for here").andExpect(status().isNoContent());
        assertEquals("Spoorsny report: PHOTO (PHOTO)", mailer.sent.get(0).subject());
        assertEquals(b.id(), jdbc.queryForObject("select target_user_id from content_report", UUID.class));
        JsonNode mine = sharedHike(a, hike);
        assertEquals(1, mine.get("photos").size());
        assertFalse(mine.toString().contains(bad.toString()));
        JsonNode row = friendsHikes(a).get(0);
        assertEquals(1, row.get("photoCount").asInt());
        assertEquals(1, row.get("firstPhotos").size());
        assertEquals(2, sharedHike(c, hike).get("photos").size());
        assertEquals(2, sharedHike(b, hike).get("photos").size());
        assertEquals(2, friendsHikes(c).get(0).get("photoCount").asInt());
    }

    @Test
    void hideAPhotoTakesItFromEveryoneButItsOwnerAndResolvesItsReports() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        User admin = admin();
        befriend(a, b);
        befriend(c, b);
        UUID hike = share().hike(b.id(), "FRIENDS", null);
        UUID bad = share().photo(b.id(), hike, null, 600);
        report(a, "PHOTO", bad, "PHOTO", null).andExpect(status().isNoContent());
        report(c, "PHOTO", bad, "ABUSE", null).andExpect(status().isNoContent());
        adminPost(admin, reportIdAbout(bad, a), "hide").andExpect(status().isNoContent());
        assertEquals(0, adminList(admin, "?open=true").size());
        assertEquals(2, adminList(admin, "?open=false").size());
        // A fourth person, who never reported it, no longer gets it either; its owner still does.
        User d = user("Dudu");
        befriend(d, b);
        assertEquals(0, sharedHike(d, hike).get("photos").size());
        assertEquals(0, friendsHikes(d).get(0).get("photoCount").asInt());
        mvc.perform(get("/api/v1/photos/" + bad + "/file").header("Authorization", auth(d)))
                .andExpect(status().isNotFound());
        assertEquals(1, sharedHike(b, hike).get("photos").size());
        mvc.perform(get("/api/v1/photos/" + bad + "/file").header("Authorization", auth(b)))
                .andExpect(status().isOk());
        // The hike itself is untouched.
        assertEquals(0, jdbc.queryForObject("select count(*) from hike where hidden_at is not null", Integer.class));
    }

    @Test
    void unhideAPhotoBringsItBack() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        User admin = admin();
        befriend(c, b);
        UUID hike = share().hike(b.id(), "PUBLIC", null);
        UUID bad = share().photo(b.id(), hike, null, 600);
        report(a, "PHOTO", bad, "PHOTO", null).andExpect(status().isNoContent());
        String id = reportIdAbout(bad, a);
        adminPost(admin, id, "hide").andExpect(status().isNoContent());
        assertEquals(0, sharedHike(c, hike).get("photos").size());
        adminPost(admin, id, "unhide").andExpect(status().isNoContent());
        assertEquals(1, sharedHike(c, hike).get("photos").size());
    }

    @Test
    void adminGetsAThumbnailLinkForAReportedPhoto() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User admin = admin();
        befriend(a, b);
        UUID hike = share().hike(b.id(), "FRIENDS", null);
        jdbc.update("update hike set description = ?, review_note = 'Steep but worth it' where id = ?", "d".repeat(300), hike);
        UUID photo = share().photo(b.id(), hike, null, 600);
        report(a, "PHOTO", photo, "PHOTO", null).andExpect(status().isNoContent());
        report(a, "HIKE", hike, "SPAM", null).andExpect(status().isNoContent());
        report(a, "USER", b.id(), "SPAM", null).andExpect(status().isNoContent());
        // The link is given whatever the hike's visibility has since become.
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        JsonNode list = adminList(admin, "");
        assertEquals(3, list.size());
        for (JsonNode r : list) {
            switch (r.get("targetType").asText()) {
                case "PHOTO" -> {
                    assertTrue(r.get("photoThumbUrl").asText().startsWith("https://api.test/api/v1/photos/" + photo + "/shared/thumb?"));
                    assertEquals("The view", r.get("excerpt").asText());
                }
                case "HIKE" -> {
                    assertTrue(r.get("photoThumbUrl").isNull());
                    assertEquals("Tokai loop\n" + "d".repeat(200) + "\nSteep but worth it", r.get("excerpt").asText());
                }
                default -> {
                    assertTrue(r.get("photoThumbUrl").isNull());
                    assertEquals("", r.get("excerpt").asText());
                }
            }
        }
        // A photo that has since been deleted has no file to link to.
        jdbc.update("update photo set deleted_at = now() where id = ?", photo);
        for (JsonNode r : adminList(admin, "")) {
            assertTrue(r.get("photoThumbUrl").isNull());
        }
    }

    @Test
    void visitsAreStillNotReportable() throws Exception {
        report(user("Annie"), "VISIT", UUID.randomUUID(), "ABUSE", null).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("That can't be reported yet."));
    }

    private UUID comment(User who, UUID hike, String text) throws Exception {
        return UUID.fromString(json.readTree(mvc.perform(post("/api/v1/hikes/" + hike + "/comments").header("Authorization", auth(who))
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("body", text))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").asText());
    }

    private int commentsSeenBy(User who, UUID hike) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/hikes/" + hike + "/comments").header("Authorization", auth(who)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).size();
    }

    @Test
    void reportACommentStoresEmailsAndHidesItFromTheReporter() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        befriend(a, b);
        befriend(c, b);
        UUID hike = share().hike(b.id(), "FRIENDS", null);
        UUID bad = comment(c, hike, "Something nasty");
        report(a, "COMMENT", bad, "ABUSE", "Please look").andExpect(status().isNoContent());
        report(a, "COMMENT", bad, "ABUSE", null).andExpect(status().isNoContent());
        assertEquals(1, count("content_report"));
        assertEquals(c.id(), jdbc.queryForObject("select target_user_id from content_report", UUID.class));
        assertEquals(1, mailer.sent.size());
        assertEquals("Spoorsny report: ABUSE (COMMENT)", mailer.sent.get(0).subject());
        assertEquals(0, commentsSeenBy(a, hike));
        assertEquals(0, friendsHikes(a).get(0).get("commentCount").asInt());
        assertEquals(1, commentsSeenBy(b, hike));
        assertEquals(1, commentsSeenBy(c, hike));
    }

    @Test
    void reportMyOwnCommentIs404() throws Exception {
        User a = user("Annie");
        UUID mine = comment(a, share().hike(a.id(), "FRIENDS", null), "Hello");
        report(a, "COMMENT", mine, "SPAM", null).andExpect(status().isNotFound());
        assertEquals(0, count("content_report"));
    }

    @Test
    void reportACommentICannotSeeIs404() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        befriend(b, c);
        UUID hidden = comment(b, share().hike(b.id(), "FRIENDS", null), "Friends only");
        UUID open = share().hike(b.id(), "PUBLIC", null);
        UUID blocked = comment(c, open, "By someone who blocked me");
        share().block(c.id(), a.id());
        UUID gone = comment(b, open, "Hidden by an admin");
        jdbc.update("update comment set hidden_at = now() where id = ?", gone);
        for (UUID id : List.of(hidden, blocked, gone, UUID.randomUUID())) {
            report(a, "COMMENT", id, "ABUSE", null).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.detail").value(NOT_FOUND));
        }
        // On an Everyone hike too, what was said is for the owner's friends.
        report(a, "COMMENT", comment(b, open, "Among friends"), "ABUSE", null).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value(NOT_FOUND));
        UUID hers = share().hike(c.id(), "FRIENDS", null);
        befriend(a, c);
        jdbc.update("delete from user_block");
        UUID readable = comment(c, hers, "For friends");
        jdbc.update("update app_user set email_verified = false where id = ?", a.id());
        report(a, "COMMENT", readable, "ABUSE", null).andExpect(status().isNotFound());
        assertEquals(0, count("content_report"));
    }

    @Test
    void hideACommentTakesItFromEveryoneAndFromTheCountsAndUnhideBringsItBack() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        User admin = admin();
        befriend(a, b);
        befriend(c, b);
        UUID hike = share().hike(b.id(), "FRIENDS", null);
        UUID bad = comment(c, hike, "Something nasty");
        report(b, "COMMENT", bad, "ABUSE", null).andExpect(status().isNoContent());
        JsonNode r = adminList(admin, "?open=true").get(0);
        assertEquals("COMMENT", r.get("targetType").asText());
        assertEquals("Something nasty", r.get("excerpt").asText());
        assertEquals("Cathy", r.get("targetUserName").asText());
        adminPost(admin, r.get("id").asText(), "hide").andExpect(status().isNoContent());
        assertEquals(0, adminList(admin, "?open=true").size());
        for (User who : List.of(a, b)) {
            assertEquals(0, commentsSeenBy(who, hike));
        }
        assertEquals(1, commentsSeenBy(c, hike)); // who wrote it
        assertEquals(0, friendsHikes(a).get(0).get("commentCount").asInt());
        // Nothing else was hidden with it.
        assertEquals(0, jdbc.queryForObject("select count(*) from hike where hidden_at is not null", Integer.class));
        adminPost(admin, r.get("id").asText(), "unhide").andExpect(status().isNoContent());
        assertEquals(1, commentsSeenBy(a, hike));
        assertEquals(1, commentsSeenBy(c, hike));
        assertEquals(0, commentsSeenBy(b, hike)); // who reported it
    }

    private String excerpt(User admin, String which) throws Exception {
        return adminList(admin, which).get(0).get("excerpt").asText();
    }

    private int copies() {
        return jdbc.queryForObject("select count(*) from content_report where reported_text is not null", Integer.class);
    }

    @Test
    void aReportedCommentIsKeptAsItWasUntilTheReportIsClosed() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User c = user("Cathy");
        User admin = admin();
        befriend(a, b);
        befriend(c, b);
        UUID hike = share().hike(b.id(), "FRIENDS", null);
        UUID bad = comment(c, hike, "Something nasty");
        report(a, "COMMENT", bad, "ABUSE", null).andExpect(status().isNoContent());
        jdbc.update("update comment set body = 'Something nice', edited_at = now() where id = ?", bad);
        assertEquals("Something nasty", excerpt(admin, "?open=true"));
        // A second reporter's report holds what they saw.
        report(b, "COMMENT", bad, "SPAM", null).andExpect(status().isNoContent());
        assertEquals(List.of("Something nasty", "Something nice"), jdbc.queryForList(
                "select reported_text from content_report order by reported_text", String.class));
        jdbc.update("delete from comment where id = ?", bad);
        assertEquals(2, copies());
        // Dismissing closes one report, and its copy goes; hiding closes the rest.
        List<UUID> ids = jdbc.queryForList("select id from content_report order by reported_text", UUID.class);
        adminPost(admin, ids.get(0).toString(), "dismiss").andExpect(status().isNoContent());
        assertEquals(1, copies());
        assertEquals("Something nice", excerpt(admin, "?open=true"));
        adminPost(admin, ids.get(1).toString(), "hide").andExpect(status().isNoContent());
        assertEquals(0, copies());
        assertEquals("", excerpt(admin, ""));
        assertEquals(2, count("content_report"));
    }

    @Test
    void theCopyOutlivesABlockButNotEitherAccount() throws Exception {
        for (boolean reporterGoes : List.of(true, false)) {
            User a = user("Annie" + reporterGoes);
            User c = user("Cathy" + reporterGoes);
            befriend(a, c);
            UUID bad = comment(c, share().hike(a.id(), "FRIENDS", null), "Something nasty");
            report(a, "COMMENT", bad, "ABUSE", null).andExpect(status().isNoContent());
            mvc.perform(put("/api/v1/blocks/" + c.id()).header("Authorization", auth(a))).andExpect(status().isNoContent());
            assertEquals(0, count("comment"));
            assertEquals(1, copies());
            mvc.perform(post("/api/v1/me/deletion").header("Authorization", auth(reporterGoes ? a : c))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"password\":\"correct-horse\",\"removeContributions\":false}")).andExpect(status().isNoContent());
            assertEquals(0, copies());
        }
        assertEquals(2, count("content_report"));
    }

    @Test
    void onlyACommentIsCopied() throws Exception {
        report(user("Annie"), "USER", user("Bobby").id(), "ABUSE", null).andExpect(status().isNoContent());
        assertEquals(0, copies());
    }

    @Test
    void noteOver1000Is400() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        report(a, "USER", b.id(), "ABUSE", "x".repeat(1001)).andExpect(status().isBadRequest());
        report(a, "USER", b.id(), "ABUSE", "x".repeat(1000)).andExpect(status().isNoContent());
    }

    @Test
    void twentyFirstReportInADayIs429() throws Exception {
        User a = user("Annie");
        for (int i = 0; i < 20; i++) {
            report(a, "USER", user("P" + i).id(), "SPAM", null).andExpect(status().isNoContent());
        }
        User extra = user("Extra");
        report(a, "USER", extra.id(), "SPAM", null).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.detail").value("You've sent a lot of reports today. Try again tomorrow."));
        // A repeat of an existing report is not new and does not count.
        report(a, "USER", jdbc.queryForObject("select target_id from content_report limit 1", UUID.class),
                "SPAM", null).andExpect(status().isNoContent());
        clock.advance(24 * 3600 + 1);
        report(a, "USER", extra.id(), "SPAM", null).andExpect(status().isNoContent());
        assertEquals(21, count("content_report"));
    }

    @Test
    void mailFailureKeepsTheReport() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        mailer.failing = true;
        report(a, "USER", b.id(), "OTHER", null).andExpect(status().isNoContent());
        assertEquals(1, count("content_report"));
    }

    @Test
    void adminEndpointsAre403ForAUser() throws Exception {
        User a = user("Annie");
        mvc.perform(get("/api/v1/admin/content-reports").header("Authorization", auth(a)))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.status").value(403));
        adminPost(a, UUID.randomUUID().toString(), "hide").andExpect(status().isForbidden());
    }

    @Test
    void adminEndpoints401SignedOut() throws Exception {
        mvc.perform(get("/api/v1/admin/content-reports")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/content-reports/" + UUID.randomUUID() + "/hide"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void hideAReviewTakesItOffTheRoutePageAndResolvesAllItsReports() throws Exception {
        User a = user("Annie");
        User c = user("Cathy");
        User b = user("Bobby");
        User admin = admin();
        UUID hike = review(b, "Bobby's view");
        review(c, "Cathy's view");
        report(a, "HIKE", hike, "SPAM", "ad").andExpect(status().isNoContent());
        clock.advance(1);
        report(c, "HIKE", hike, "OTHER", null).andExpect(status().isNoContent());

        JsonNode list = adminList(admin, "");
        assertEquals(2, list.size());
        JsonNode first = list.get(0);
        assertEquals("HIKE", first.get("targetType").asText());
        assertEquals(hike.toString(), first.get("targetId").asText());
        assertEquals(b.id().toString(), first.get("targetUserId").asText());
        assertEquals("Bobby", first.get("targetUserName").asText());
        assertEquals("Bobby's view", first.get("excerpt").asText());
        assertEquals(2, first.get("reportsOnTarget").asInt());
        assertEquals("Cathy", first.get("reporterName").asText()); // newest first
        assertTrue(first.get("resolvedAt").isNull());

        adminPost(admin, reportIdAbout(hike, a), "hide").andExpect(status().isNoContent());
        assertNotNull(jdbc.queryForObject("select hidden_at from hike where id = ?", Timestamp.class, hike));
        assertEquals(2, jdbc.queryForObject(
                "select count(*) from content_report where resolution = 'HIDDEN' and resolved_at is not null", Integer.class));
        JsonNode pub = reviews(null);
        assertEquals(List.of("Cathy's view"), notes(pub));
        assertEquals(1, pub.get("people").asInt());
        adminPost(admin, reportIdAbout(hike, a), "hide").andExpect(status().isNoContent());
    }

    @Test
    void aReviewByADeletedAccountCanBeReportedAndHidden() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User admin = admin();
        UUID hike = review(b, "Bobby's view");
        // Bobby deletes the account and keeps the reviews: they stay on the route as "Former member".
        mvc.perform(post("/api/v1/me/deletion").header("Authorization", auth(b)).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("password", "correct-horse", "removeContributions", false))))
                .andExpect(status().is2xxSuccessful());
        assertEquals(List.of("Bobby's view"), notes(reviews(null)));

        report(a, "HIKE", hike, "ABUSE", null).andExpect(status().isNoContent());
        JsonNode list = adminList(admin, "");
        assertEquals(1, list.size());
        assertEquals("Former member", list.get(0).get("targetUserName").asText());
        assertEquals("Bobby's view", list.get(0).get("excerpt").asText());

        adminPost(admin, reportIdAbout(hike, a), "hide").andExpect(status().isNoContent());
        assertTrue(notes(reviews(null)).isEmpty());
        // A deleted account itself still cannot be reported as a person.
        report(a, "USER", b.id(), "ABUSE", null).andExpect(status().isNotFound());
    }

    @Test
    void unhideBringsItBack() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        User admin = admin();
        UUID hike = review(b, "Bobby's view");
        report(a, "HIKE", hike, "SPAM", null).andExpect(status().isNoContent());
        String id = reportIdAbout(hike, a);
        adminPost(admin, id, "hide").andExpect(status().isNoContent());
        assertEquals(0, reviews(null).get("reviews").size());
        adminPost(admin, id, "unhide").andExpect(status().isNoContent());
        assertNull(jdbc.queryForObject("select hidden_at from hike where id = ?", Timestamp.class, hike));
        assertEquals(List.of("Bobby's view"), notes(reviews(null)));
        assertEquals(1, jdbc.queryForObject(
                "select count(*) from content_report where resolution = 'HIDDEN'", Integer.class));
        adminPost(admin, UUID.randomUUID().toString(), "unhide").andExpect(status().isNotFound());
    }

    @Test
    void hideAPersonRemovesThemFromSearchInvitesRequestsAndReviews() throws Exception {
        User a = user("Annie");
        User h = user("Hidden Harry");
        User other = user("Other Olive");
        User admin = admin();
        review(h, "Harry's view");
        review(other, "Olive's view");
        String invite = json.readTree(mvc.perform(post("/api/v1/friends/invites").header("Authorization", auth(h)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("token").asText();
        report(a, "USER", h.id(), "ABUSE", null).andExpect(status().isNoContent());
        // A report about a person changes nothing for the reporter.
        assertEquals(2, reviews(a).get("reviews").size());

        adminPost(admin, reportIdAbout(h.id(), a), "hide").andExpect(status().isNoContent());
        assertNotNull(jdbc.queryForObject("select hidden_at from app_user where id = ?", Timestamp.class, h.id()));

        JsonNode found = json.readTree(mvc.perform(get("/api/v1/people/search").param("q", "Hidden")
                        .header("Authorization", auth(other))).andExpect(status().isOk()).andReturn()
                .getResponse().getContentAsString());
        assertEquals(0, found.size());
        mvc.perform(post("/api/v1/friends/invites/redeem").header("Authorization", auth(other))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("token", invite))))
                .andExpect(status().isNotFound());
        mvc.perform(post("/api/v1/friends/requests").header("Authorization", auth(h))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("userId", other.id()))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.relation").value("REQUEST_SENT"));
        assertEquals(0, count("friend_request"));
        JsonNode pub = reviews(null);
        assertEquals(List.of("Olive's view"), notes(pub));
        assertEquals(1, pub.get("people").asInt());
    }

    @Test
    void dismissResolvesOnlyThatReport() throws Exception {
        User a = user("Annie");
        User c = user("Cathy");
        User b = user("Bobby");
        User admin = admin();
        report(a, "USER", b.id(), "SPAM", null).andExpect(status().isNoContent());
        report(c, "USER", b.id(), "SPAM", null).andExpect(status().isNoContent());
        adminPost(admin, reportIdAbout(b.id(), a), "dismiss").andExpect(status().isNoContent());
        adminPost(admin, reportIdAbout(b.id(), a), "dismiss").andExpect(status().isNoContent());
        assertEquals("DISMISSED", jdbc.queryForObject(
                "select resolution from content_report where reporter_id = ?", String.class, a.id()));
        assertNull(jdbc.queryForObject("select resolution from content_report where reporter_id = ?", String.class, c.id()));
        assertNull(jdbc.queryForObject("select hidden_at from app_user where id = ?", Timestamp.class, b.id()));
        adminPost(admin, UUID.randomUUID().toString(), "dismiss").andExpect(status().isNotFound());
    }

    @Test
    void openFilterShowsOnlyUnresolved() throws Exception {
        User a = user("Annie");
        User c = user("Cathy");
        User b = user("Bobby");
        User admin = admin();
        report(a, "USER", b.id(), "SPAM", null).andExpect(status().isNoContent());
        report(c, "USER", b.id(), "SPAM", null).andExpect(status().isNoContent());
        adminPost(admin, reportIdAbout(b.id(), a), "dismiss").andExpect(status().isNoContent());
        assertEquals(1, adminList(admin, "?open=true").size());
        assertEquals("Cathy", adminList(admin, "?open=true").get(0).get("reporterName").asText());
        assertEquals(1, adminList(admin, "?open=false").size());
        assertEquals("DISMISSED", adminList(admin, "?open=false").get(0).get("resolution").asText());
        assertEquals(2, adminList(admin, "").size());
        assertEquals("", adminList(admin, "").get(0).get("excerpt").asText());
    }

    private String picture(User u) {
        UUID id = UUID.randomUUID();
        jdbc.update("update app_user set avatar_id = ? where id = ?", id, u.id());
        String key = "avatars/" + u.id() + "/" + id;
        store.put(key, 40_000, Instant.now());
        return key;
    }

    private static String link(String key) {
        return "https://api.test/api/v1/pictures/" + key.substring(key.lastIndexOf('/') + 1) + "?";
    }

    private JsonNode found(User who, String q) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/people/search").param("q", q).header("Authorization", auth(who)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    @Test
    void adminRemovesAPictureWithoutHidingThePerson() throws Exception {
        User me = user("Me Myself");
        User sam = user("Sam van Wyk");
        User admin = admin();
        String key = picture(sam);
        report(me, "USER", sam.id(), "PHOTO", null).andExpect(status().isNoContent());
        JsonNode listed = adminList(admin, "?open=true").get(0);
        assertTrue(listed.get("avatarUrl").asText().startsWith(link(key)));
        assertTrue(listed.get("photoThumbUrl").isNull());

        adminPost(admin, listed.get("id").asText(), "remove-picture").andExpect(status().isNoContent());

        assertFalse(store.keys().contains(key));
        JsonNode person = found(me, "sam");
        assertEquals(1, person.size());
        assertTrue(person.get(0).get("avatarUrl").isNull());
        assertEquals(0, adminList(admin, "?open=true").size());
        JsonNode resolved = adminList(admin, "?open=false").get(0);
        assertEquals("PICTURE_REMOVED", resolved.get("resolution").asText());
        assertTrue(resolved.get("avatarUrl").isNull());
    }

    @Test
    void removePictureIsForReportsOfPeopleOnly() throws Exception {
        User me = user("Me Myself");
        User sam = user("Sam van Wyk");
        User admin = admin();
        befriend(me, sam);
        UUID hike = plainHike(sam);
        jdbc.update("update hike set finished_at = now() where id = ?", hike);
        String key = picture(sam);
        report(me, "HIKE", hike, "OTHER", null).andExpect(status().isNoContent());
        assertTrue(adminList(admin, "").get(0).get("avatarUrl").isNull());
        adminPost(admin, reportIdAbout(hike, me), "remove-picture").andExpect(status().isNotFound());
        assertTrue(store.keys().contains(key));
    }

    @Test
    void removePictureIs403ForAUser() throws Exception {
        User me = user("Me Myself");
        User sam = user("Sam van Wyk");
        String key = picture(sam);
        report(me, "USER", sam.id(), "PHOTO", null).andExpect(status().isNoContent());
        adminPost(me, reportIdAbout(sam.id(), me), "remove-picture").andExpect(status().isForbidden());
        assertTrue(store.keys().contains(key));
    }

    @Test
    void aHiddenPersonsPictureIsStillShownToTheAdmin() throws Exception {
        User me = user("Me Myself");
        User sam = user("Sam van Wyk");
        User admin = admin();
        String key = picture(sam);
        report(me, "USER", sam.id(), "PHOTO", null).andExpect(status().isNoContent());
        adminPost(admin, reportIdAbout(sam.id(), me), "hide").andExpect(status().isNoContent());
        assertTrue(adminList(admin, "?open=false").get(0).get("avatarUrl").asText().startsWith(link(key)));
        assertEquals(0, found(me, "sam").size());
        // The admin's link opens it, though nobody else's would.
        mvc.perform(get(java.net.URI.create(adminList(admin, "?open=false").get(0).get("avatarUrl").asText())))
                .andExpect(status().isOk());
    }
}
