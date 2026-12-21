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
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.media.MediaSweep;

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

    @BeforeEach
    void clean() {
        store.failing = false;
        store.keys().forEach(store::delete);
        jdbc.update("delete from track");
        jdbc.update("delete from report_confirmation");
        jdbc.update("delete from report");
        jdbc.update("delete from hike");
        jdbc.update("delete from identity");
        jdbc.update("delete from refresh_token");
        jdbc.update("delete from app_user");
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

    private UUID track(UUID user, String key) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into track (id, user_id, name, source, added_at, distance_m, file_bytes,"
                + " client_updated_at, revision, received_at)"
                + " values (?, ?, 'Walk', 'RECORDED', now(), 100, 10, now(), 1, now())", id, user);
        store.put(key == null ? "tracks/" + user + "/" + id + ".json.gz" : key, 10, java.time.Instant.now());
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
                .andExpect(jsonPath("$.reviews[0].displayName").value("Former member"));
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
    void accountDeletionRemovesTracksAndTheirFiles() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        Member other = register("thandi@example.com", "Thandi");
        track(m.id(), null);
        track(m.id(), null);
        UUID theirs = track(other.id(), null);

        // Tracks are private, so they go even when contributions stay.
        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        assertThat(count("select count(*) from track where user_id = ?", m.id())).isZero();
        assertThat(count("select count(*) from track where user_id = ?", other.id())).isEqualTo(1);
        assertThat(store.keys()).containsExactly("tracks/" + other.id() + "/" + theirs + ".json.gz");
    }

    @Test
    void deletionSurvivesStorageBeingDownAndTheSweepFinishesTheJob() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        UUID t = track(m.id(), null);
        String key = "tracks/" + m.id() + "/" + t + ".json.gz";
        store.failing = true;

        assertThat(delete(m, "correct-horse", true)).isEqualTo(204);

        assertThat(count("select count(*) from track where user_id = ?", m.id())).isZero();
        assertThat(store.keys()).containsExactly(key);
        store.failing = false;
        store.put(key, 10, java.time.Instant.now().minus(java.time.Duration.ofHours(30)));
        assertThat(sweep.sweep()).isEqualTo(1);
        assertThat(store.keys()).isEmpty();
    }

    @Test
    void keptReviewedHikesLoseTheirTrackLink() throws Exception {
        Member m = register("sam@example.com", "Sam van Wyk");
        UUID reviewed = hike(m.id(), true);
        UUID t = track(m.id(), null);
        jdbc.update("update hike set track_id = ? where id = ?", t, reviewed);

        assertThat(delete(m, "correct-horse", false)).isEqualTo(204);

        assertThat(jdbc.queryForObject("select track_id from hike where id = ?", UUID.class, reviewed)).isNull();
    }
}
