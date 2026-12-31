package za.kaapspoor.server.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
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
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.ownroute.LineFiles;
import za.kaapspoor.server.media.MediaSweep;
import za.kaapspoor.server.premium.TesterCodeService;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class AccountDeletionApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired InMemoryMediaStore store;
    @Autowired MediaSweep sweep;
    @Autowired TesterCodeService testerCodes;

    @BeforeEach
    void clean() {
        store.failing = false;
        store.keys().forEach(store::delete);
        TestData.wipe(jdbc);
        jdbc.update("delete from route where id = 'd'");
        jdbc.update("insert into route (id, title, area, graded, updated_at)"
                + " values ('d', 'Deletion', '{Cape Town}', true, now())");
    }

    private record Member(UUID id, String access, String refresh) {}

    private Member register(String email, String name) throws Exception {
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", name))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        JsonNode n = json.readTree(body);
        UUID id = jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
        jdbc.update("update app_user set email_verified = true where id = ?", id);
        return new Member(id, n.get("accessToken").asText(), n.get("refreshToken").asText());
    }

    private UUID hike(UUID user, boolean reviewed) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into hike (id, user_id, route_id, hiked_on, notes, visibility, notes_visibility, plan,"
                        + " started_at, finished_at, client_updated_at, revision, received_at,"
                        + " review_enjoyment, review_note)"
                        + " values (?, ?, 'd', date '2026-11-02', 'private words', 'PUBLIC', 'PRIVATE',"
                        + " '{\"reversed\":false}'::jsonb, now() - interval '5 hours', now() - interval '1 hour',"
                        + " now() - interval '2 days', 1, now() - interval '2 days', ?, ?)",
                id, user, reviewed ? 4 : null, reviewed ? "lovely ridge" : null);
        return id;
    }

    private UUID ownRoute(UUID user) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into own_route (id, user_id, name, source, added_at, distance_m, file_bytes,"
                + " client_updated_at, revision, received_at)"
                + " values (?, ?, 'Walk', 'IMPORTED', now(), 100, 10, now(), 1, now())", id, user);
        store.put(LineFiles.key(user, id), 10, java.time.Instant.now());
        return id;
    }

    /** Gives the hike a line, from one place to another 4.6 km east; returns its file's key. */
    private String line(UUID user, UUID hike) {
        UUID file = UUID.randomUUID();
        jdbc.update("update hike set line = ST_GeogFromText('MULTILINESTRING((18.4 -33.95, 18.45 -33.95))'), line_source = 'RECORDED',"
                + " line_bbox = '{18.4,-33.95,18.45,-33.95}', line_started_at = now(), line_ended_at = now(), distance_m = 4600, ascent_m = 20,"
                + " moving_s = 3600, figures_mark = 205, file_id = ?, file_bytes = 10 where id = ?", file, hike);
        store.put(LineFiles.key(user, file), 10, java.time.Instant.now());
        return LineFiles.key(user, file);
    }

    private UUID photo(UUID user, UUID hikeId) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into photo (id, user_id, hike_id, description, width, height, full_bytes, thumb_bytes,"
                + " client_updated_at, revision, received_at) values (?, ?, ?, 'view', 1600, 1200, 400000, 40000,"
                + " now(), 1, now())", id, user, hikeId);
        store.put("photos/" + user + "/" + id + "/full", 400_000, java.time.Instant.now());
        store.put("photos/" + user + "/" + id + "/thumb", 40_000, java.time.Instant.now());
        return id;
    }

    private UUID report(UUID user, UUID hikeId) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into report (id, user_id, route_id, hike_id, category, note, observed_at, received_at)"
                + " values (?, ?, 'd', ?, 'OBSTRUCTION', 'tree down', now(), now())", id, user, hikeId);
        return id;
    }

    private void confirm(UUID report, UUID user) {
        jdbc.update("insert into report_confirmation (report_id, user_id, answer, answered_at)"
                + " values (?, ?, 'STILL_THERE', now())", report, user);
    }

    private int delete(Member m, String password, boolean removeContributions) throws Exception {
        return mvc.perform(post("/api/v1/me/deletion")
                        .header("Authorization", "Bearer " + m.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("password", password, "removeContributions", removeContributions))))
                .andReturn().getResponse().getStatus();
    }

    private int count(String sql, Object... args) {
        return jdbc.queryForObject(sql, Integer.class, args);
    }

    @Test
    void theAccountCanNoLongerBeUsedAndItsEmailIsFree() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + m.access()))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", "sam@example.com", "password", "correct-horse"))))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/refresh").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("refreshToken", m.refresh()))))
                .andExpect(status().isUnauthorized());

        Map<String, Object> row = jdbc.queryForMap("select * from app_user where id = ?", m.id());
        assertThat(row.get("email")).isNull();
        assertThat(row.get("password_hash")).isNull();
        assertThat(row.get("display_name")).isEqualTo("Former member");
        assertThat(row.get("deleted_at")).isNotNull();
        assertThat(count("select count(*) from refresh_token where user_id = ?", m.id())).isZero();

        // The same email registers afresh, as a different account.
        Member again = register("sam@example.com", "Sam again");
        assertThat(again.id()).isNotEqualTo(m.id());
    }

    @Test
    void aDeletedAccountsHikesAreInNoFriendsList() throws Exception {
        Member sam = register("sam@example.com", "Sam van Wyk");
        Member thandi = register("thandi@example.com", "Thandi");
        jdbc.update("insert into friendship (user_a, user_b, created_at)"
                + " values (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now())", sam.id(), thandi.id(), sam.id(), thandi.id());
        UUID reviewed = hike(sam.id(), true);
        UUID plain = hike(sam.id(), false);
        String before = mvc.perform(get("/api/v1/friends/hikes").header("Authorization", "Bearer " + thandi.access()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(before).get("hikes").size()).isEqualTo(2);

        // The reviews are kept; the hikes that carry them are no longer anyone's hike to look at.
        assertThat(delete(sam, "correct-horse", false)).isEqualTo(204);
        assertThat(count("select count(*) from hike where id = ?", reviewed)).isEqualTo(1);
        String after = mvc.perform(get("/api/v1/friends/hikes").header("Authorization", "Bearer " + thandi.access()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(after).get("hikes").size()).isZero();
        for (UUID id : new UUID[] {reviewed, plain}) {
            mvc.perform(get("/api/v1/hikes/" + id + "/shared").header("Authorization", "Bearer " + thandi.access()))
                    .andExpect(status().isNotFound());
        }
    }

    @Test
    void aWrongPasswordChangesNothing() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        hike(m.id(), true);
        assertThat(delete(m, "not-the-password", true)).isEqualTo(403);
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + m.access()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("sam@example.com"));
        assertThat(count("select count(*) from hike where user_id = ?", m.id())).isEqualTo(1);
    }

    @Test
    void needsSigningIn() throws Exception {
        mvc.perform(post("/api/v1/me/deletion").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"x\",\"removeContributions\":true}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void keepingContributionsLeavesReviewsAndReportsButNothingPrivate() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        UUID reviewed = hike(m.id(), true);
        UUID plain = hike(m.id(), false);
        UUID mine = report(m.id(), plain);
        UUID theirs = report(other.id(), null);
        confirm(mine, other.id());
        confirm(theirs, m.id());

        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        assertThat(count("select count(*) from hike where id = ?", plain)).isZero();
        Map<String, Object> kept = jdbc.queryForMap("select * from hike where id = ?", reviewed);
        assertThat(((Number) kept.get("review_enjoyment")).intValue()).isEqualTo(4);
        assertThat(kept.get("review_note")).isEqualTo("lovely ridge");
        assertThat(kept.get("hiked_on")).isNotNull();
        assertThat(kept.get("notes")).isEqualTo("");
        assertThat(kept.get("plan")).isNull();
        assertThat(kept.get("started_at")).isNull();
        assertThat(kept.get("finished_at")).isNull();

        Map<String, Object> rep = jdbc.queryForMap("select * from report where id = ?", mine);
        assertThat(rep.get("note")).isEqualTo("tree down");
        assertThat(rep.get("hike_id")).isNull();
        assertThat(count("select count(*) from report_confirmation")).isEqualTo(2);

        mvc.perform(get("/api/v1/routes/d/reviews"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reviews[0].displayName").value("Former member"))
                // The times go, but it was a recorded hike shared with Everyone: its review still gives the month.
                .andExpect(jsonPath("$.reviews[0].month").value("2026-11"));
    }

    @Test
    void aKeptReviewOfAHikeLoggedByHandGivesNoMonthItDidNotGiveBefore() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        UUID id = hike(m.id(), true);
        jdbc.update("update hike set started_at = null, finished_at = null where id = ?", id);

        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        mvc.perform(get("/api/v1/routes/d/reviews"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reviews[0].displayName").value("Former member"))
                .andExpect(jsonPath("$.reviews[0].month").isEmpty());
    }

    @Test
    void removingContributionsLeavesOnlyOtherPeoplesWork() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        hike(m.id(), true);
        UUID plain = hike(m.id(), false);
        UUID mine = report(m.id(), plain);
        UUID theirs = report(other.id(), null);
        UUID theirHike = hike(other.id(), true);
        confirm(mine, other.id());
        confirm(theirs, m.id());

        assertThat(delete(m, "correct-horse", true)).isEqualTo(204);

        assertThat(count("select count(*) from hike where user_id = ?", m.id())).isZero();
        assertThat(count("select count(*) from report where user_id = ?", m.id())).isZero();
        assertThat(count("select count(*) from report_confirmation")).isZero();
        assertThat(count("select count(*) from report where id = ?", theirs)).isEqualTo(1);
        assertThat(count("select count(*) from hike where id = ?", theirHike)).isEqualTo(1);
    }

    @Test
    void accountDeletionRemovesRoutesToFollowAndTheirFiles() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        ownRoute(m.id());
        ownRoute(m.id());
        UUID theirs = ownRoute(other.id());

        // They are private, so they go even when contributions stay.
        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        assertThat(count("select count(*) from own_route where user_id = ?", m.id())).isZero();
        assertThat(count("select count(*) from own_route where user_id = ?", other.id())).isEqualTo(1);
        assertThat(store.keys()).containsExactly("tracks/" + other.id() + "/" + theirs + ".json.gz");
    }

    @Test
    void deletingTheAccountRemovesHikeFilesByFileId() throws Exception {
        for (boolean remove : new boolean[] {false, true}) {
            Member m = register("sam" + remove + "@example.com", "Sam van Wyk");
            Member other = register("thandi" + remove + "@example.com", "Thandi");
            String reviewed = line(m.id(), hike(m.id(), true));
            String plain = line(m.id(), hike(m.id(), false));
            String theirs = line(other.id(), hike(other.id(), false));
            assertThat(store.keys()).contains(reviewed, plain, theirs);

            assertThat(delete(m, "correct-horse", remove)).isEqualTo(204);

            assertThat(store.keys()).contains(theirs).doesNotContain(reviewed, plain);
        }
    }

    @Test
    void accountDeletionRemovesTheHiddenZonesOfItsHikes() throws Exception {
        for (boolean remove : new boolean[] {false, true}) {
            Member m = register("sam" + remove + "@example.com", "Sam van Wyk");
            Member other = register("thandi" + remove + "@example.com", "Thandi");
            line(m.id(), hike(m.id(), true));
            line(other.id(), hike(other.id(), true));
            assertThat(count("select count(*) from hide_zone where user_id = ?", m.id())).isEqualTo(2);

            assertThat(delete(m, "correct-horse", remove)).isEqualTo(204);

            assertThat(count("select count(*) from hide_zone where user_id = ?", m.id())).isZero();
            assertThat(count("select count(*) from hide_zone where user_id = ?", other.id())).isEqualTo(2);
        }
    }

    @Test
    void deletionSurvivesStorageBeingDownAndTheSweepFinishesTheJob() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        UUID t = ownRoute(m.id());
        String key = "tracks/" + m.id() + "/" + t + ".json.gz";
        store.failing = true;

        assertThat(delete(m, "correct-horse", true)).isEqualTo(204);

        assertThat(count("select count(*) from own_route where user_id = ?", m.id())).isZero();
        assertThat(store.keys()).containsExactly(key);
        store.failing = false;
        store.put(key, 10, java.time.Instant.now().minus(java.time.Duration.ofHours(30)));
        assertThat(sweep.sweep()).isEqualTo(1);
        assertThat(store.keys()).isEmpty();
    }

    @Test
    void accountDeletionRemovesPhotosAndTheirFiles() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        // A reviewed hike stays when contributions stay; its photos go all the same.
        UUID reviewed = hike(m.id(), true);
        UUID plain = hike(m.id(), false);
        photo(m.id(), reviewed);
        photo(m.id(), plain);
        UUID theirHike = hike(other.id(), false);
        UUID theirs = photo(other.id(), theirHike);

        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        assertThat(count("select count(*) from photo where user_id = ?", m.id())).isZero();
        assertThat(count("select count(*) from hike where id = ?", reviewed)).isEqualTo(1);
        assertThat(store.keys()).containsExactlyInAnyOrder(
                "photos/" + other.id() + "/" + theirs + "/full", "photos/" + other.id() + "/" + theirs + "/thumb");
    }

    private void landmark(String id) {
        jdbc.update("insert into landmark (id, region, name, kind, location, updated_at) values (?, 'cape-town', ?, 'hut',"
                + " ST_SetSRID(ST_MakePoint(18.4, -33.97), 4326)::geography, now()) on conflict do nothing", id, id);
    }

    /** A visit of the landmark: ticked by the hike, or by hand when hikeId is null. */
    private UUID visit(UUID user, String landmarkId, UUID hikeId) {
        landmark(landmarkId);
        UUID id = UUID.randomUUID();
        jdbc.update("insert into visit (id, user_id, landmark_id, hike_id, description, visibility, client_updated_at,"
                + " revision, received_at) values (?, ?, ?, ?, ?, ?, now(), 1, now())",
                id, user, landmarkId, hikeId, hikeId == null ? "a cold night" : "", hikeId == null ? "FRIENDS" : null);
        return id;
    }

    private UUID visitPhoto(UUID user, UUID visitId) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into photo (id, user_id, visit_id, description, width, height, full_bytes, thumb_bytes,"
                + " client_updated_at, revision, received_at) values (?, ?, ?, 'door', 1600, 1200, 400000, 40000,"
                + " now(), 1, now())", id, user, visitId);
        store.put("photos/" + user + "/" + id + "/full", 400_000, java.time.Instant.now());
        store.put("photos/" + user + "/" + id + "/thumb", 40_000, java.time.Instant.now());
        return id;
    }

    @Test
    void accountDeletionRemovesVisitsAndTheirPhotos() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        // A reviewed hike stays when contributions stay; the visits it ticked go all the same.
        UUID reviewed = hike(m.id(), true);
        visit(m.id(), "cape-town/hut", reviewed);
        visit(m.id(), "cape-town/cave", hike(m.id(), false));
        UUID byHand = visit(m.id(), "cape-town/hut", null);
        visitPhoto(m.id(), byHand);
        // A visit removed earlier is a row too, and goes.
        jdbc.update("update visit set deleted_at = now() where id = ?", visit(m.id(), "cape-town/peak", null));
        UUID theirs = visit(other.id(), "cape-town/hut", null);
        UUID theirPhoto = visitPhoto(other.id(), theirs);

        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        assertThat(count("select count(*) from visit where user_id = ?", m.id())).isZero();
        assertThat(count("select count(*) from photo where user_id = ?", m.id())).isZero();
        assertThat(count("select count(*) from hike where id = ?", reviewed)).isEqualTo(1);
        assertThat(count("select count(*) from visit where id = ?", theirs)).isEqualTo(1);
        assertThat(count("select count(*) from landmark")).isEqualTo(3);
        assertThat(store.keys()).containsExactlyInAnyOrder(
                "photos/" + other.id() + "/" + theirPhoto + "/full", "photos/" + other.id() + "/" + theirPhoto + "/thumb");
    }

    @Test
    void removingContributionsTakesTheVisitsToo() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        visit(m.id(), "cape-town/hut", hike(m.id(), true));
        visitPhoto(m.id(), visit(m.id(), "cape-town/hut", null));

        assertThat(delete(m, "correct-horse", true)).isEqualTo(204);

        assertThat(count("select count(*) from visit")).isZero();
        assertThat(count("select count(*) from hike")).isZero();
        assertThat(store.keys()).isEmpty();
    }

    @Test
    void photoDeletionSurvivesStorageBeingDownAndTheSweepFinishesTheJob() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        UUID p = photo(m.id(), hike(m.id(), false));
        store.failing = true;

        assertThat(delete(m, "correct-horse", true)).isEqualTo(204);

        assertThat(count("select count(*) from photo where user_id = ?", m.id())).isZero();
        assertThat(store.keys()).hasSize(2);
        store.failing = false;
        java.time.Instant old = java.time.Instant.now().minus(java.time.Duration.ofHours(30));
        store.put("photos/" + m.id() + "/" + p + "/full", 10, old);
        store.put("photos/" + m.id() + "/" + p + "/thumb", 10, old);
        assertThat(sweep.sweep()).isEqualTo(2);
        assertThat(store.keys()).isEmpty();
    }

    private String invite(Member m) throws Exception {
        String body = mvc.perform(post("/api/v1/friends/invites").header("Authorization", "Bearer " + m.access()))
                .andExpect(status().is2xxSuccessful())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("token").asText();
    }

    private void redeem(Member who, String token) throws Exception {
        mvc.perform(post("/api/v1/friends/invites/redeem").header("Authorization", "Bearer " + who.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("token", token))))
                .andExpect(status().is2xxSuccessful());
    }

    private void request(UUID from, UUID to, boolean declined) {
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at, declined_at)"
                + " values (?, ?, ?, now(), " + (declined ? "now()" : "null") + ")", UUID.randomUUID(), from, to);
    }

    private void block(UUID blocker, UUID blocked) {
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", blocker, blocked);
    }

    private void contentReport(UUID reporter, UUID targetUser) {
        jdbc.update("insert into content_report (id, reporter_id, target_type, target_id, target_user_id, reason,"
                + " created_at) values (?, ?, 'USER', ?, ?, 'SPAM', now())",
                UUID.randomUUID(), reporter, targetUser, targetUser);
    }

    private JsonNode overview(Member who) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/friends").header("Authorization", "Bearer " + who.access()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    @Test
    void deletionRemovesFriendshipsRequestsBlocksAndInvites() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member friend = register("thandi@example.com", "Thandi");
        Member asked = register("asked@example.com", "Asked");
        Member asker = register("asker@example.com", "Asker");
        Member decliner = register("decliner@example.com", "Decliner");
        Member blockedByMe = register("b1@example.com", "Blocked One");
        Member blockingMe = register("b2@example.com", "Blocker Two");
        jdbc.update("update app_user set searchable = true where id = ?", m.id());
        redeem(friend, invite(m));
        invite(m);
        request(m.id(), asked.id(), false);
        request(asker.id(), m.id(), false);
        request(decliner.id(), m.id(), true);
        request(m.id(), decliner.id(), true);
        block(m.id(), blockedByMe.id());
        block(blockingMe.id(), m.id());
        assertThat(overview(friend).get("friends")).hasSize(1);
        assertThat(overview(asked).get("incoming")).hasSize(1);
        assertThat(overview(asker).get("outgoing")).hasSize(1);

        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        assertThat(count("select count(*) from friendship where user_a = ? or user_b = ?", m.id(), m.id())).isZero();
        assertThat(count("select count(*) from friend_request where from_user = ? or to_user = ?", m.id(), m.id()))
                .isZero();
        assertThat(count("select count(*) from user_block where blocker = ? or blocked = ?", m.id(), m.id()))
                .isZero();
        assertThat(count("select count(*) from friend_invite where user_id = ?", m.id())).isZero();
        assertThat(jdbc.queryForObject("select searchable from app_user where id = ?", Boolean.class, m.id()))
                .isFalse();
        for (Member other : new Member[] {friend, asked, asker, decliner, blockedByMe, blockingMe}) {
            JsonNode o = overview(other);
            assertThat(o.get("friends")).isEmpty();
            assertThat(o.get("incoming")).isEmpty();
            assertThat(o.get("outgoing")).isEmpty();
        }
    }

    @Test
    void deletionKeepsReportsAboutThemAndUnnamesReportsByThem() throws Exception {
        for (boolean remove : new boolean[] {false, true}) {
            jdbc.update("delete from content_report");
            Member m = register("sam" + remove + "@example.com", "Sam van Wyk");
            Member other = register("thandi" + remove + "@example.com", "Thandi");
            contentReport(m.id(), other.id());
            contentReport(other.id(), m.id());

            assertThat(delete(m, "correct-horse", remove)).isEqualTo(204);

            assertThat(count("select count(*) from content_report")).isEqualTo(2);
            assertThat(count("select count(*) from content_report where target_user_id = ? and reporter_id = ?",
                    m.id(), other.id())).isEqualTo(1);
            assertThat(count("select count(*) from content_report where target_user_id = ? and reporter_id is null",
                    other.id())).isEqualTo(1);
        }
    }

    @Test
    void deletedPersonsInviteLinkIs404() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        String token = invite(m);
        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        mvc.perform(post("/api/v1/friends/invites/redeem").header("Authorization", "Bearer " + other.access())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("token", token))))
                .andExpect(status().isNotFound());
    }

    @Test
    void keptReviewedHikesLoseTheirLineAndAllThatCameWithIt() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        UUID reviewed = hike(m.id(), true);
        line(m.id(), reviewed);

        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        assertThat(count("select count(*) from hike where id = ? and review_note = 'lovely ridge' and file_bytes = 0 and num_nonnulls(line, line_bbox,"
                + " line_source, line_started_at, line_ended_at, distance_m, ascent_m, moving_s, figures_mark, file_id, start_zone_id,"
                + " end_zone_id) = 0", reviewed)).isEqualTo(1);
    }

    @Test
    void deletionRemovesThePicture() throws Exception {
        Member m = register("pic@example.com", "Pic Ture");
        UUID avatar = UUID.randomUUID();
        String key = "avatars/" + m.id() + "/" + avatar;
        jdbc.update("update app_user set avatar_id = ? where id = ?", avatar, m.id());
        store.put(key, 10, java.time.Instant.now().minus(java.time.Duration.ofDays(2)));

        store.failing = true; // the account goes even when storage is down; the sweep finishes the job
        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);
        assertThat(jdbc.queryForObject("select avatar_id from app_user where id = ?", UUID.class, m.id())).isNull();
        assertThat(store.keys()).containsExactly(key);
        store.failing = false;
        sweep.sweep();
        assertThat(store.keys()).isEmpty();
    }

    @Test
    void thePictureGoesWithTheAccountAtOnce() throws Exception {
        Member m = register("pic2@example.com", "Pic Two");
        UUID avatar = UUID.randomUUID();
        jdbc.update("update app_user set avatar_id = ? where id = ?", avatar, m.id());
        store.put("avatars/" + m.id() + "/" + avatar, 10, java.time.Instant.now());
        assertThat(delete(m, "correct-horse", true)).isEqualTo(204);
        assertThat(store.keys()).isEmpty();
    }

    private void testerCode(String code, int maxUses) {
        jdbc.update("insert into tester_code (code, label, max_uses, expires_at, grant_ends_at, created_at)"
                + " values (?, 'Club', ?, now() + interval '30 days', now() + interval '60 days', now())", code, maxUses);
    }

    private void useCode(String code, UUID user) {
        jdbc.update("insert into tester_code_use (code, user_id, used_at) values (?, ?, now())", code, user);
        jdbc.update("update app_user set founding_tester = true where id = ?", user);
        jdbc.update("insert into premium_grant (id, user_id, reason, ends_at, created_at)"
                + " values (?, ?, 'TESTER', now() + interval '60 days', now())", UUID.randomUUID(), user);
    }

    @Test
    void deletionRevokesGrantsAndForgetsTheTesterMark() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        testerCode("ABCDEFGHJK", 5);
        useCode("ABCDEFGHJK", m.id());
        useCode("ABCDEFGHJK", other.id());
        jdbc.update("insert into premium_grant (id, user_id, reason, note, created_at) values (?, ?, 'OWNER', 'Sam from the club', now())",
                UUID.randomUUID(), m.id());
        jdbc.update("update app_user set free_region_group = 'drakensberg', free_region_chosen_at = now(),"
                + " trial_used_at = now() where id = ?", m.id());

        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        // The grants stay as rows and are ended; what an admin wrote on them goes, since it may name the person.
        assertThat(count("select count(*) from premium_grant where user_id = ? and note <> ''", m.id())).isZero();
        assertThat(count("select count(*) from premium_grant where user_id = ?", m.id())).isEqualTo(2);
        assertThat(count("select count(*) from premium_grant where user_id = ? and revoked_at is null", m.id())).isZero();
        assertThat(jdbc.queryForMap("select founding_tester, free_region_group, free_region_chosen_at,"
                + " trial_used_at is not null as trial_kept from app_user where id = ?", m.id()))
                .containsEntry("founding_tester", false).containsEntry("free_region_group", null)
                .containsEntry("free_region_chosen_at", null).containsEntry("trial_kept", true);
        // Nobody else's are touched.
        assertThat(count("select count(*) from premium_grant where user_id = ? and revoked_at is null", other.id()))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("select founding_tester from app_user where id = ?", Boolean.class, other.id()))
                .isTrue();
        mvc.perform(get("/api/v1/me/premium").header("Authorization", "Bearer " + m.access()))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void deletionKeepsSubscriptionAndEventRows() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        jdbc.update("insert into subscription (id, user_id, source, reference, plan, state, period_end, will_renew,"
                + " started_at, updated_at, checked_at) values (?, ?, 'WEB', 'SUB_keep', 'YEARLY', 'ACTIVE',"
                + " now() + interval '200 days', true, now(), now(), now())", UUID.randomUUID(), m.id());
        jdbc.update("insert into billing_event (source, event_id, type, user_id, received_at)"
                + " values ('WEB', 'evt-keep', 'charge.success', ?, now())", m.id());

        assertThat(delete(m, "correct-horse", true)).isEqualTo(204);

        assertThat(count("select count(*) from subscription where user_id = ? and state = 'ACTIVE'", m.id())).isEqualTo(1);
        assertThat(count("select count(*) from billing_event where user_id = ?", m.id())).isEqualTo(1);
        assertThat(jdbc.queryForObject("select display_name from app_user where id = ?", String.class, m.id()))
                .isEqualTo("Former member");
    }

    @Test
    void aCodeUsedByADeletedAccountHasItsPlaceBack() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        testerCode("ABCDEFGHJK", 2);
        useCode("ABCDEFGHJK", m.id());
        useCode("ABCDEFGHJK", other.id());
        assertThat(testerCodes.list().get(0).used()).isEqualTo(2);

        assertThat(delete(m, "correct-horse", true)).isEqualTo(204);

        assertThat(testerCodes.list().get(0).used()).isEqualTo(1);
        assertThat(count("select count(*) from tester_code_use where user_id = ?", other.id())).isEqualTo(1);
    }
}
