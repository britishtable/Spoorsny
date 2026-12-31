package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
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
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/** The file of a hike's line: sent and fetched at the hike's own addresses. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class HikeLineApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    private PhotoFixtures f;

    @BeforeEach
    void fixtures() {
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
    }

    @AfterEach
    void wipe() {
        clock.reset();
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
        store.signedBytes.clear();
    }

    private ResultActions upload(String token, UUID hike, UUID fileId, long bytes) throws Exception {
        return send(token, hike, json.createObjectNode().put("bytes", bytes).put("fileId", fileId.toString()));
    }

    private ResultActions send(String token, UUID hike, ObjectNode body) throws Exception {
        return mvc.perform(post("/api/v2/hikes/" + hike + "/line/upload").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    private ResultActions file(String token, UUID hike) throws Exception {
        return mvc.perform(get("/api/v2/hikes/" + hike + "/line/file").header("Authorization", "Bearer " + token));
    }

    private String key(String email, UUID fileId) {
        return "tracks/" + f.userId(email) + "/" + fileId + ".json.gz";
    }

    private ObjectNode hike(UUID fileId) {
        ObjectNode b = f.hikeBody("PRIVATE", clock.instant(), true);
        ObjectNode line = b.putObject("line").put("fileId", fileId.toString()).put("source", "RECORDED");
        ArrayNode segment = line.putArray("line").addArray();
        segment.addArray().add(18.40).add(-33.95);
        segment.addArray().add(18.43).add(-33.95);
        return b;
    }

    /** A hike with the file, which is in storage. */
    private UUID withFile(String email, String token, UUID hike, UUID fileId) throws Exception {
        store.put(key(email, fileId), 1234, clock.instant());
        f.putHike(token, hike, hike(fileId)).andExpect(status().isOk()).andExpect(jsonPath("$.line.fileId").value(fileId.toString()));
        return hike;
    }

    private void isSavedWithoutItsLine(String token, UUID hike, UUID fileId) throws Exception {
        f.putHike(token, hike, hike(fileId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Tokai loop")).andExpect(jsonPath("$.line").value(nullValue()));
    }

    @Test
    void theFileGoesUpUnderTheOwnersKeyAndThenTheHikeHasItsLine() throws Exception {
        String t = f.register("a@example.com");
        UUID hike = UUID.randomUUID();
        UUID fileId = UUID.randomUUID();
        // Before the hike itself is on the account: the file goes first.
        upload(t, hike, fileId, 123_456).andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("https://media.test/put/" + key("a@example.com", fileId)))
                .andExpect(jsonPath("$.headers['Content-Type']").value("application/gzip"))
                .andExpect(jsonPath("$.expiresAt").exists());
        assertThat(store.signedBytes).containsEntry(key("a@example.com", fileId), 123_456L);
        withFile("a@example.com", t, hike, fileId);
        file(t, hike).andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("https://media.test/get/" + key("a@example.com", fileId)));
        // And again, if its file is to be sent again.
        upload(t, hike, fileId, 1234).andExpect(status().isOk());
    }

    @Test
    void anUnverifiedAddressSendsNoFileAndTheHikeIsStillSaved() throws Exception {
        String t = f.registerUnverified("a@example.com");
        UUID hike = UUID.randomUUID();
        UUID fileId = UUID.randomUUID();
        upload(t, hike, fileId, 1000).andExpect(status().isForbidden()).andExpect(jsonPath("$.detail").value(Verification.NOT_VERIFIED));
        isSavedWithoutItsLine(t, hike, fileId);
    }

    @Test
    void aFileOverFiveMegabytesIsRefusedAndTheHikeIsStillSaved() throws Exception {
        String t = f.register("a@example.com");
        UUID hike = UUID.randomUUID();
        UUID fileId = UUID.randomUUID();
        for (long bytes : new long[] {5_000_001, 0, -1}) {
            upload(t, hike, fileId, bytes).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Say how big the line's file is: at most 5 MB."));
        }
        send(t, hike, json.createObjectNode().put("fileId", fileId.toString())).andExpect(status().isBadRequest());
        send(t, hike, json.createObjectNode().put("bytes", 1000)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A line's file needs its fileId."));
        isSavedWithoutItsLine(t, hike, fileId);
        upload(t, hike, fileId, 5_000_000).andExpect(status().isOk());
    }

    @Test
    void aFullAccountSendsNoFileAndTheHikeIsStillSaved() throws Exception {
        String t = f.register("a@example.com");
        UUID walked = withFile("a@example.com", t, UUID.randomUUID(), UUID.randomUUID());
        UUID route = UUID.randomUUID();
        jdbc.update("insert into own_route (id, user_id, name, source, added_at, distance_m, file_bytes, client_updated_at, revision,"
                + " received_at) values (?, ?, 'To follow', 'IMPORTED', now(), 3000, 100000000, now(), 1, now())", route, f.userId("a@example.com"));
        jdbc.update("update hike set file_bytes = 99999000 where id = ?", walked);
        UUID hike = UUID.randomUUID();
        UUID fileId = UUID.randomUUID();
        upload(t, hike, fileId, 1001).andExpect(status().isConflict()).andExpect(jsonPath("$.detail")
                .value("Your hikes and routes fill the 200 MB an account can keep. Delete some to add more."));
        isSavedWithoutItsLine(t, hike, fileId);
        upload(t, hike, fileId, 1000).andExpect(status().isOk());
    }

    @Test
    void anotherHikesFileIsRefusedAndTheHikeIsStillSavedWithoutTheLine() throws Exception {
        String t = f.register("a@example.com");
        UUID fileId = UUID.randomUUID();
        withFile("a@example.com", t, UUID.randomUUID(), fileId);
        UUID hike = UUID.randomUUID();
        for (UUID id : new UUID[] {hike, fileId}) {
            upload(t, id, fileId, 1000).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.detail").value("Another hike has that line."));
        }
        // With the line it is told so again; it is saved once it says nothing of it.
        f.putHike(t, hike, hike(fileId)).andExpect(status().isConflict());
        ObjectNode b = hike(fileId);
        b.remove("line");
        f.putHike(t, hike, b).andExpect(status().isOk()).andExpect(jsonPath("$.line").value(nullValue()));
    }

    @Test
    void theHikeMadeForARecordingDoesNotStopTheHikersOwn() throws Exception {
        String t = f.register("a@example.com");
        UUID fileId = UUID.randomUUID();
        withFile("a@example.com", t, fileId, fileId);
        upload(t, UUID.randomUUID(), fileId, 1000).andExpect(status().isOk());
        upload(t, fileId, fileId, 1000).andExpect(status().isOk());
    }

    /** "I walked this" leaves a tombstone of the route under the very id of the hike's file. */
    @Test
    void aRouteThatWasWalkedDoesNotStopItsFile() throws Exception {
        String t = f.register("a@example.com");
        UUID fileId = UUID.randomUUID();
        UUID hike = UUID.randomUUID();
        store.put(key("a@example.com", fileId), 1234, clock.instant());
        mvc.perform(put("/api/v2/routes/" + fileId).header("Authorization", "Bearer " + t).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"To follow\",\"source\":\"IMPORTED\",\"addedAt\":\"" + clock.instant() + "\",\"distanceM\":3000,"
                        + "\"updatedAt\":\"" + clock.instant() + "\",\"deleted\":false}")).andExpect(status().isOk());
        withFile("a@example.com", t, hike, fileId);
        assertThat(jdbc.queryForObject("select deleted_at is not null from own_route where id = ?", Boolean.class, fileId)).isTrue();
        upload(t, hike, fileId, 1000).andExpect(status().isOk());
        mvc.perform(post("/api/v2/routes/" + fileId + "/upload").header("Authorization", "Bearer " + t)
                .contentType(MediaType.APPLICATION_JSON).content("{\"bytes\":1000}")).andExpect(status().isConflict());
    }

    @Test
    void theFileLinkIsTheOwnersAlone() throws Exception {
        String a = f.register("a@example.com");
        String b = f.register("b@example.com");
        UUID hike = withFile("a@example.com", a, UUID.randomUUID(), UUID.randomUUID());
        jdbc.update("update hike set visibility = 'PUBLIC', share_confirmed = true where id = ?", hike);
        file(a, hike).andExpect(status().isOk());
        file(b, hike).andExpect(status().isNotFound());
        // And there is none of a hike with no file, a deleted one, or none at all.
        UUID bare = f.hike(a, "PRIVATE", clock.instant());
        file(a, bare).andExpect(status().isNotFound());
        f.deleteHike(a, hike, clock.instant());
        file(a, hike).andExpect(status().isNotFound());
        file(a, UUID.randomUUID()).andExpect(status().isNotFound());
    }

    @Test
    void bothAskForASignIn() throws Exception {
        String hike = "/api/v2/hikes/" + UUID.randomUUID() + "/line/";
        mvc.perform(post(hike + "upload").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
        mvc.perform(get(hike + "file")).andExpect(status().isUnauthorized());
    }
}
