package za.kaapspoor.server.ownroute;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Map;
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
import za.kaapspoor.server.hike.ShareFixtures;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class OwnRouteApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    @BeforeEach
    void clean() {
        clock.reset();
        wipe();
    }

    @AfterEach
    void tidy() {
        wipe();
    }

    private void wipe() {
        store.failing = false;
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private String register(String email) throws Exception {
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", "Sam"))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        jdbc.update("update app_user set email_verified = true where email = ?", email);
        return json.readTree(body).get("accessToken").asText();
    }

    private UUID userId(String email) {
        return jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
    }

    private String key(String email, UUID id) {
        return "tracks/" + userId(email) + "/" + id + ".json.gz";
    }

    private ObjectNode body(String name, Instant updatedAt) {
        ObjectNode n = json.createObjectNode();
        n.put("name", name);
        n.put("source", "IMPORTED");
        n.put("addedAt", updatedAt.toString());
        n.put("distanceM", 4200.5);
        n.put("ascentM", 310);
        n.putArray("bbox").add(18.4).add(-34.0).add(18.5).add(-33.9);
        ArrayNode segments = n.putArray("line");
        ArrayNode seg = segments.addArray();
        seg.addArray().add(18.4).add(-33.9);
        seg.addArray().add(18.45).add(-33.95);
        seg.addArray().add(18.5).add(-34.0);
        n.put("updatedAt", updatedAt.toString());
        n.put("deleted", false);
        return n;
    }

    private ResultActions putRaw(String token, UUID id, ObjectNode body) throws Exception {
        return mvc.perform(put("/api/v1/tracks/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    private JsonNode putOk(String token, UUID id, ObjectNode body) throws Exception {
        String s = putRaw(token, id, body).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    private JsonNode feed(String token, String query) throws Exception {
        String s = mvc.perform(get("/api/v1/tracks" + query).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    private Instant at(long secondsFromNow) {
        return clock.instant().plusSeconds(secondsFromNow);
    }

    private org.springframework.test.web.servlet.ResultActions upload(String token, UUID id, long bytes) throws Exception {
        return mvc.perform(post("/api/v1/tracks/" + id + "/upload").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"bytes\":" + bytes + "}"));
    }

    private void plant(String email, UUID id, long bytes) {
        store.put(key(email, id), bytes, clock.instant());
    }

    @Test
    void aTimeIsComparedToTheMillisecondTheAppKeeps() throws Exception {
        String token = register("fast@example.com");
        UUID id = UUID.randomUUID();
        plant("fast@example.com", id, 100);
        // The phone's clock runs ahead, and the server's own time has microseconds.
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        clock.set(now.plusNanos(456_000));
        JsonNode first = putOk(token, id, body("first", now.plusSeconds(600)));
        assertEquals(now, Instant.parse(first.get("updatedAt").asText()));
        assertEquals("same", putOk(token, id, body("same", now)).get("name").asText());

        // A row from before times were kept to the millisecond.
        jdbc.update("update own_route set client_updated_at = ? where id = ?", java.sql.Timestamp.from(now.plusNanos(456_000)), id);
        clock.advance(10);
        assertEquals("same", putOk(token, id, body("older", now.minusMillis(1))).get("name").asText());
        assertEquals("equal", putOk(token, id, body("equal", now)).get("name").asText());
        assertEquals("newer", putOk(token, id, body("newer", now.plusMillis(1))).get("name").asText());
    }

    @Test
    void keepsTheTerrainTheFiguresAreFromOnlyWithTheWriteThatSaysIt() throws Exception {
        String token = register("terrain@example.com");
        UUID id = UUID.randomUUID();
        plant("terrain@example.com", id, 100);
        ObjectNode said = body("Walk", at(-60));
        said.put("terrain", 2);
        assertEquals(2, putOk(token, id, said).get("terrain").asInt());
        assertEquals(2, feed(token, "").get("routes").get(0).get("terrain").asInt());
        // The same version again, from an app that does not say: the figures are its own, so the mark goes.
        assertTrue(putOk(token, id, body("Walk", at(-60))).get("terrain").isNull());
        said.put("terrain", -1);
        putRaw(token, id, said).andExpect(status().isBadRequest());
    }

    @Test
    void putWithoutFileIs409() throws Exception {
        String t = register("a@example.com");
        putRaw(t, UUID.randomUUID(), body("Walk", at(0)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Upload the route's file first."));
    }

    @Test
    void putAfterUploadStoresRecordAndBytes() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 120_000);
        JsonNode r = putOk(t, id, body("Walk", at(0)));
        assertEquals(120_000, r.get("fileBytes").asLong());
        assertEquals(1, r.get("revision").asLong());
        assertEquals("Walk", r.get("name").asText());
        assertEquals(4, r.get("bbox").size());
        JsonNode seg = r.get("line").get(0);
        assertEquals(3, seg.size());
        assertEquals(18.45, seg.get(1).get(0).asDouble(), 1e-9);
        assertEquals(-33.95, seg.get(1).get(1).asDouble(), 1e-9);
        // The same line comes back through the feed, read from the database.
        JsonNode f = feed(t, "?since=0").get("routes").get(0);
        assertEquals(18.5, f.get("line").get(0).get(2).get(0).asDouble(), 1e-9);
        assertArrayEquals(new double[] {18.4, -34.0, 18.5, -33.9},
                new double[] {f.get("bbox").get(0).asDouble(), f.get("bbox").get(1).asDouble(),
                        f.get("bbox").get(2).asDouble(), f.get("bbox").get(3).asDouble()}, 1e-9);
    }

    @Test
    void fileOverFiveMbIsRefusedAndRemoved() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 5_000_001);
        putRaw(t, id, body("Walk", at(0))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A route's file can be at most 5 MB."));
        assertFalse(store.keys().contains(key("a@example.com", id)));
        assertEquals(0, jdbc.queryForObject("select count(*) from own_route", Integer.class));
    }

    /** What a hiker may be shown never says track. */
    @Test
    void whatIsRefusedIsSaidOfARoute() throws Exception {
        String a = register("a@example.com");
        String b = register("b@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(a, id, body("Walk", at(0)));
        putRaw(b, id, body("Mine", at(0))).andExpect(jsonPath("$.detail").value("This route id is already in use."));
        upload(b, id, 100).andExpect(jsonPath("$.detail").value("This route id is already in use."));
        upload(a, id, 0).andExpect(jsonPath("$.detail").value("Say how big the line's file is: at most 5 MB."));
        putRaw(a, id, body("x".repeat(121), at(0))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A route's name can be at most 120 characters."));
        jdbc.update("update own_route set file_bytes = 200000000 where id = ?", id);
        upload(a, UUID.randomUUID(), 1).andExpect(jsonPath("$.detail")
                .value("Your hikes and routes fill the 200 MB an account can keep. Delete some to add more."));
        jdbc.update("update own_route set file_bytes = 100 where id = ?", id);
        mvc.perform(post("/api/v1/tracks/" + id + "/upload").header("Authorization", "Bearer " + a))
                .andExpect(jsonPath("$.detail").value("Update Spoorsny to upload this route."));
    }

    @Test
    void lineOver2000PointsIs400() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 10);
        ObjectNode b = body("Walk", at(0));
        ArrayNode big = json.createArrayNode();
        for (int i = 0; i < 2001; i++) big.addArray().add(18.0 + i * 1e-5).add(-33.9);
        b.putArray("line").add(big);
        putRaw(t, id, b).andExpect(status().isBadRequest());
    }

    @Test
    void longTrailsFitDistanceAndAscentCaps() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 10);
        ObjectNode b = body("Walk", at(0));
        b.put("distanceM", 5_000_000);
        b.put("ascentM", 100_000);
        JsonNode r = putOk(t, id, b);
        assertEquals(5_000_000, r.get("distanceM").asDouble());
        assertEquals(100_000, r.get("ascentM").asInt());

        b.put("updatedAt", at(1).toString());
        b.put("distanceM", 5_000_000.5);
        putRaw(t, id, b).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Distance must be between 0 and 5,000,000 m."));
        b.put("distanceM", 4200.5);
        b.put("ascentM", 100_001);
        putRaw(t, id, b).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Ascent must be between 0 and 100,000 m."));
    }

    @Test
    void segmentOfOnePointIs400() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 10);
        ObjectNode b = body("Walk", at(0));
        b.putArray("line").addArray().addArray().add(18.4).add(-33.9);
        putRaw(t, id, b).andExpect(status().isBadRequest());
    }

    @Test
    void lonLatOutOfRangeIs400() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 10);
        ObjectNode b = body("Walk", at(0));
        ArrayNode seg = b.putArray("line").addArray();
        seg.addArray().add(18.4).add(-33.9);
        seg.addArray().add(181).add(-33.9);
        putRaw(t, id, b).andExpect(status().isBadRequest());
        ObjectNode c = body("Walk", at(0));
        ArrayNode seg2 = c.putArray("line").addArray();
        seg2.addArray().add(18.4).add(-33.9);
        seg2.addArray().add(18.4).add(91);
        putRaw(t, id, c).andExpect(status().isBadRequest());
    }

    @Test
    void uploadUrlSignsTheOwnersKey() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        upload(t, id, 1000)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("https://media.test/put/" + key("a@example.com", id)))
                .andExpect(jsonPath("$.headers['Content-Type']").value("application/gzip"));
    }

    @Test
    void uploadUrlSignsTheDeclaredSizeSoNothingLargerGoesUp() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        upload(t, id, 123_456).andExpect(status().isOk());
        assertEquals(123_456L, store.signedBytes.get(key("a@example.com", id)));
    }

    @Test
    void uploadUrlOverFiveMegabytesIs400AndWithoutASizeAsksForAnUpdate() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        // I5: builds from before sizes were sent stop trying a track for good on a 400 or 409, but back off and
        // try again on anything else: 426 keeps their tracks waiting until the app is updated.
        mvc.perform(post("/api/v1/tracks/" + id + "/upload").header("Authorization", "Bearer " + t))
                .andExpect(status().isUpgradeRequired());
        mvc.perform(post("/api/v1/tracks/" + id + "/upload").header("Authorization", "Bearer " + t)
                        .contentType(org.springframework.http.MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUpgradeRequired());
        upload(t, id, 0).andExpect(status().isBadRequest());
        upload(t, id, 5_000_001).andExpect(status().isBadRequest());
        upload(t, id, 5_000_000).andExpect(status().isOk());
    }

    @Test
    void anAccountsHikesAndRoutesHaveATotalStorageCap() throws Exception {
        String t = register("a@example.com");
        UUID owner = jdbc.queryForObject("select id from app_user where email = 'a@example.com'", UUID.class);
        UUID first = UUID.randomUUID();
        plant("a@example.com", first, 100);
        putOk(t, first, body("Walk", at(0)));
        // As if the account already kept nearly its whole allowance.
        jdbc.update("update own_route set file_bytes = ? where id = ?", 200_000_000L - 1_000, first);
        upload(t, UUID.randomUUID(), 1_000).andExpect(status().isOk());
        upload(t, UUID.randomUUID(), 1_001).andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("200 MB")));
        // A hike's file counts with them.
        UUID hike = new ShareFixtures(jdbc).hike(owner, "PRIVATE", "MULTILINESTRING((18.4 -33.9, 18.5 -34))");
        upload(t, UUID.randomUUID(), 991).andExpect(status().isConflict());
        upload(t, UUID.randomUUID(), 990).andExpect(status().isOk());
        jdbc.update("update own_route set file_bytes = 0");
        jdbc.update("update hike set file_bytes = ? where id = ?", 200_000_000L - 1_000, hike);
        upload(t, UUID.randomUUID(), 1_001).andExpect(status().isConflict());
        jdbc.update("update hike set file_bytes = 0");
        // A deleted route no longer counts.
        assertEquals(1, jdbc.update("update own_route set file_bytes = 0 where user_id = ?", owner));
        upload(t, UUID.randomUUID(), 1_001).andExpect(status().isOk());
    }

    @Test
    void uploadUrlForSomeoneElsesIdIs409() throws Exception {
        String a = register("a@example.com");
        String b = register("b@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(a, id, body("Walk", at(0)));
        upload(b, id, 1000)
                .andExpect(status().isConflict());
        putRaw(b, id, body("Mine", at(0))).andExpect(status().isConflict());
    }

    @Test
    void uploadUrlForTombstoneIs409() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(t, id, body("Walk", at(0)));
        ObjectNode del = body("Walk", at(0));
        del.put("deleted", true);
        putOk(t, id, del);
        upload(t, id, 1000)
                .andExpect(status().isConflict());
    }

    @Test
    void fileUrlIsOwnerOnly() throws Exception {
        String a = register("a@example.com");
        String b = register("b@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(a, id, body("Walk", at(0)));
        mvc.perform(get("/api/v1/tracks/" + id + "/file").header("Authorization", "Bearer " + a))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("https://media.test/get/" + key("a@example.com", id)));
        mvc.perform(get("/api/v1/tracks/" + id + "/file").header("Authorization", "Bearer " + b))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/tracks/" + UUID.randomUUID() + "/file").header("Authorization", "Bearer " + a))
                .andExpect(status().isNotFound());
    }

    @Test
    void changesPageBySinceLikeHikes() throws Exception {
        String t = register("a@example.com");
        for (int i = 0; i < 3; i++) {
            UUID id = UUID.randomUUID();
            plant("a@example.com", id, 100);
            putOk(t, id, body("Walk " + i, at(0)));
        }
        JsonNode f = feed(t, "?since=1&limit=1");
        assertEquals(1, f.get("routes").size());
        assertEquals(2, f.get("routes").get(0).get("revision").asLong());
        assertEquals(2, f.get("next").asLong());
        assertTrue(f.get("hasMore").asBoolean());
    }

    @Test
    void olderWriteLoses() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(t, id, body("newer", at(0)));
        JsonNode r = putOk(t, id, body("older", at(-60)));
        assertEquals("newer", r.get("name").asText());
        assertEquals(1, r.get("revision").asLong());
        assertEquals(1, feed(t, "").get("next").asLong());
    }

    @Test
    void tombstoneIsFinal() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(t, id, body("Walk", at(0)));
        clock.advance(1);
        ObjectNode del = body("Walk", at(0));
        del.put("deleted", true);
        putOk(t, id, del);
        clock.advance(1);
        JsonNode again = putOk(t, id, body("Back", at(0)));
        assertTrue(again.get("deleted").asBoolean());
        assertEquals("", again.get("name").asText());
        assertEquals(2, again.get("revision").asLong());
    }

    @Test
    void tombstoneScrubsAndDeletesObject() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(t, id, body("Walk", at(0)));
        clock.advance(1);
        ObjectNode del = body("Walk", at(0));
        del.put("deleted", true);
        JsonNode tomb = putOk(t, id, del);
        assertTrue(tomb.get("deleted").asBoolean());
        assertEquals("", tomb.get("name").asText());
        assertTrue(tomb.get("line").isNull());
        assertTrue(tomb.get("bbox").isNull());
        assertTrue(tomb.get("ascentM").isNull());
        assertEquals(0, tomb.get("fileBytes").asLong());
        assertFalse(store.keys().contains(key("a@example.com", id)));
        assertEquals(1, jdbc.queryForObject(
                "select count(*) from own_route where line is null and name = ''", Integer.class));
    }

    @Test
    void deletingARouteLeavesAFileThatALiveHikeHas() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(t, id, body("Walk", at(0)));
        UUID hike = new ShareFixtures(jdbc)
                .hike(userId("a@example.com"), "PRIVATE", "MULTILINESTRING((18.4 -33.9, 18.5 -34))");
        jdbc.update("update hike set file_id = ? where id = ?", id, hike);
        ObjectNode del = body("Walk", at(0));
        del.put("deleted", true);
        assertTrue(putOk(t, id, del).get("deleted").asBoolean());
        assertTrue(store.keys().contains(key("a@example.com", id)));
    }

    /** A live hike with the file, whose line it is. */
    private UUID hikeWithFile(UUID file) {
        UUID hike = new ShareFixtures(jdbc)
                .hike(userId("a@example.com"), "PRIVATE", "MULTILINESTRING((18.4 -33.9, 18.5 -34))");
        jdbc.update("update hike set file_id = ? where id = ?", file, hike);
        return hike;
    }

    @Test
    void aFileTooLargeForARouteIsLeftWhereALiveHikeHasIt() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(t, id, body("Walk", at(0)));
        hikeWithFile(id);
        plant("a@example.com", id, 5_000_001);
        putRaw(t, id, body("Walk", at(1))).andExpect(status().isBadRequest());
        assertTrue(store.keys().contains(key("a@example.com", id)));
    }

    @Test
    void aRouteCannotBeMadeUnderAHikesFile() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        UUID hike = hikeWithFile(id);
        // Nor may its upload put another file in place of the hike's.
        for (ResultActions refused : new ResultActions[] {putRaw(t, id, body("Walk", at(0))), upload(t, id, 100)}) {
            refused.andExpect(status().isConflict()).andExpect(jsonPath("$.detail").value("A hike has that line."));
        }
        assertEquals(0, feed(t, "").get("routes").size());
        // A deleted one takes nothing from the hike.
        assertTrue(putOk(t, id, body("Walk", at(0)).put("deleted", true)).get("deleted").asBoolean());
        assertTrue(store.keys().contains(key("a@example.com", id)));
        // Free again once the hike is gone.
        jdbc.update("update hike set deleted_at = now(), file_id = null where id = ?", hike);
        jdbc.update("delete from own_route");
        putOk(t, id, body("Walk", at(0)));
    }

    @Test
    void tombstoneSurvivesAFailedObjectDelete() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        plant("a@example.com", id, 100);
        putOk(t, id, body("Walk", at(0)));
        clock.advance(1);
        store.failing = true;
        ObjectNode del = body("Walk", at(0));
        del.put("deleted", true);
        assertTrue(putOk(t, id, del).get("deleted").asBoolean());
        assertTrue(store.keys().contains(key("a@example.com", id)));
    }
}
