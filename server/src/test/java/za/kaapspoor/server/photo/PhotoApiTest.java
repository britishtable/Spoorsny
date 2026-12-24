package za.kaapspoor.server.photo;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.photo.PhotoFixtures.key;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class PhotoApiTest {

    static final String A = "a@example.com";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    PhotoFixtures f;

    @BeforeEach
    void clean() {
        clock.reset();
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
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

    private Instant at(long secondsFromNow) {
        return clock.instant().plusSeconds(secondsFromNow);
    }

    @Test
    void uploadGivesTwoSignedPutsOfTheDeclaredSizes() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        UUID me = f.userId(A);
        f.upload(t, id, hike, 412_345, 23_456)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.full.url").value("https://media.test/put/" + key(me, id, "full")))
                .andExpect(jsonPath("$.thumb.url").value("https://media.test/put/" + key(me, id, "thumb")))
                .andExpect(jsonPath("$.full.headers['Content-Type']").value("image/jpeg"))
                .andExpect(jsonPath("$.thumb.headers['Content-Type']").value("image/jpeg"));
        // The length is signed into each URL: storage refuses anything bigger or smaller.
        assertEquals(412_345L, store.signedBytes.get(key(me, id, "full")));
        assertEquals(23_456L, store.signedBytes.get(key(me, id, "thumb")));
    }

    @Test
    void uploadWithoutSizesOrOverTheCapsIs400() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        mvc.perform(post("/api/v1/photos/" + id + "/upload").header("Authorization", "Bearer " + t))
                .andExpect(status().isBadRequest());
        f.upload(t, id, hike, 0, 10).andExpect(status().isBadRequest());
        f.upload(t, id, hike, 10, 0).andExpect(status().isBadRequest());
        f.upload(t, id, hike, 3_000_001, 10)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A photo can be at most 3 MB."));
        f.upload(t, id, hike, 10, 300_001)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A thumbnail can be at most 300 KB."));
        f.upload(t, id, hike, 3_000_000, 300_000).andExpect(status().isOk());
    }

    @Test
    void anUnverifiedAccountGetsNoUploadLinks() throws Exception {
        String t = f.registerUnverified(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        f.upload(t, UUID.randomUUID(), hike, 10, 10).andExpect(status().isForbidden());
    }

    @Test
    void aRecordedPhotoIsReSignedOnlyWhenAFileIsMissing() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = f.photo(t, A, hike, at(0), 10, 10);
        f.upload(t, id, hike, 10, 10)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("This photo is already uploaded."));
        store.delete(key(f.userId(A), id, "full"));
        f.upload(t, id, hike, 10, 10).andExpect(status().isOk());
    }

    @Test
    void noUploadLinksForANewPhotoOnAFullHike() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        for (int i = 0; i < 20; i++) {
            f.photo(t, A, hike, at(0), 10, 10);
        }
        f.upload(t, UUID.randomUUID(), hike, 10, 10)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("You've added 20 photos, the most for a hike."));
    }

    @Test
    void putWithoutBothFilesIs409() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        store.put(key(f.userId(A), id, "full"), 400_000, clock.instant());
        f.putPhoto(t, id, f.photoBody(hike, at(0)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Upload the photo first."));
    }

    @Test
    void putAfterUploadStoresRecordAndBytes() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 400_000, 40_000, clock.instant());
        JsonNode r = f.putPhotoOk(t, id, f.photoBody(hike, at(0)));
        assertEquals(400_000, r.get("fullBytes").asLong());
        assertEquals(40_000, r.get("thumbBytes").asLong());
        assertEquals(1, r.get("revision").asLong());
        assertEquals(hike.toString(), r.get("hikeId").asText());
        assertEquals("The view from the top", r.get("description").asText());
        assertEquals(1600, r.get("width").asInt());
        JsonNode fed = f.feed(t, "?since=0").get("photos").get(0);
        assertEquals(18.42, fed.get("pin").get(0).asDouble(), 1e-9);
        assertEquals(-33.95, fed.get("pin").get(1).asDouble(), 1e-9);
        assertEquals(1234.5, fed.get("pinAlongM").asDouble(), 1e-9);
        assertEquals(at(-3600).toString(), fed.get("takenAt").asText());
    }

    @Test
    void unpinnedPhotoHasNullPin() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        ObjectNode b = f.photoBody(hike, at(0));
        b.putNull("pin");
        b.putNull("pinAlongM");
        b.putNull("takenAt");
        JsonNode r = f.putPhotoOk(t, id, b);
        assertTrue(r.get("pin").isNull());
        assertTrue(r.get("pinAlongM").isNull());
        assertTrue(r.get("takenAt").isNull());
    }

    @Test
    void oversizedFilesAreRefusedAndRemoved() throws Exception {
        String t = f.register(A);
        UUID me = f.userId(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        f.plant(me, id, 3_000_001, 40_000, clock.instant());
        f.putPhoto(t, id, f.photoBody(hike, at(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A photo can be at most 3 MB."));
        assertFalse(store.keys().contains(key(me, id, "full")));
        assertFalse(store.keys().contains(key(me, id, "thumb")));

        UUID id2 = UUID.randomUUID();
        f.plant(me, id2, 400_000, 300_001, clock.instant());
        f.putPhoto(t, id2, f.photoBody(hike, at(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A thumbnail can be at most 300 KB."));
        assertFalse(store.keys().contains(key(me, id2, "full")));
        assertFalse(store.keys().contains(key(me, id2, "thumb")));
        assertEquals(0, jdbc.queryForObject("select count(*) from photo", Integer.class));
    }

    @Test
    void aFileThatIsNotAJpegIsRefusedAndRemoved() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID me = f.userId(A);
        for (String bad : new String[] {"thumb", "full"}) {
            UUID id = UUID.randomUUID();
            f.plant(me, id, 1000, 100, at(0));
            store.putHead(key(me, id, bad), "<html><script>".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
            f.putPhoto(t, id, f.photoBody(hike, at(0)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("That file isn't a photo."));
            assertFalse(store.keys().contains(key(me, id, "full")));
            assertFalse(store.keys().contains(key(me, id, "thumb")));
        }
        // Nothing was recorded, and a real photo still goes in.
        assertEquals(0, f.feed(t, "?since=0").get("photos").size());
        f.photo(t, A, hike, at(0), 1000, 100);
        assertEquals(1, f.feed(t, "?since=0").get("photos").size());
    }

    @Test
    void aFileTooShortToBeAJpegIsRefused() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID me = f.userId(A);
        UUID id = UUID.randomUUID();
        f.plant(me, id, 2, 100, at(0));
        store.putHead(key(me, id, "full"), new byte[] {(byte) 0xFF, (byte) 0xD8});
        f.putPhoto(t, id, f.photoBody(hike, at(0))).andExpect(status().isBadRequest());
    }

    @Test
    void hikeNotOnServerYetIs409() throws Exception {
        String t = f.register(A);
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        f.putPhoto(t, id, f.photoBody(UUID.randomUUID(), at(0)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Add the hike first."));
    }

    @Test
    void hikeDeletedIs409() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        clock.advance(1);
        f.deleteHike(t, hike, at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        f.putPhoto(t, id, f.photoBody(hike, at(0)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("That hike has been deleted."));
    }

    @Test
    void someoneElsesHikeIs409WithTheSameWordsAsUnknown() throws Exception {
        String a = f.register(A);
        String b = f.register("b@example.com");
        UUID hikeOfA = f.hike(a, "PUBLIC", at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId("b@example.com"), id, 10, 10, clock.instant());
        f.putPhoto(b, id, f.photoBody(hikeOfA, at(0)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Add the hike first."));
    }

    @Test
    void photoCannotMoveHike() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID other = f.hike(t, "FRIENDS", at(0));
        UUID id = f.photo(t, A, hike, at(0), 10, 10);
        clock.advance(1);
        f.putPhoto(t, id, f.photoBody(other, at(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A photo stays with its hike."));
    }

    @Test
    void descriptionOver500Is400() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        ObjectNode b = f.photoBody(hike, at(0));
        b.put("description", "x".repeat(501));
        f.putPhoto(t, id, b)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A description can be at most 500 characters."));
        b.put("description", "x".repeat(500));
        assertEquals(500, f.putPhotoOk(t, id, b).get("description").asText().length());
    }

    @Test
    void pinMustBeWholeAndInRange() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        ObjectNode noAlong = f.photoBody(hike, at(0));
        noAlong.putNull("pinAlongM");
        f.putPhoto(t, id, noAlong).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A pin needs a position and a distance along the line."));
        ObjectNode noPin = f.photoBody(hike, at(0));
        noPin.putNull("pin");
        f.putPhoto(t, id, noPin).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A pin needs a position and a distance along the line."));
        ObjectNode farLon = f.photoBody(hike, at(0));
        farLon.putArray("pin").add(181).add(-33.9);
        f.putPhoto(t, id, farLon).andExpect(status().isBadRequest());
        ObjectNode shortPin = f.photoBody(hike, at(0));
        shortPin.putArray("pin").add(18.4);
        f.putPhoto(t, id, shortPin).andExpect(status().isBadRequest());
        ObjectNode backwards = f.photoBody(hike, at(0));
        backwards.put("pinAlongM", -1);
        f.putPhoto(t, id, backwards).andExpect(status().isBadRequest());
    }

    @Test
    void sizeMustBeSensible() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        for (int[] wh : new int[][] {{0, 100}, {100, 0}, {4001, 100}, {100, 4001}}) {
            ObjectNode b = f.photoBody(hike, at(0));
            b.put("width", wh[0]);
            b.put("height", wh[1]);
            f.putPhoto(t, id, b).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("A photo's size must be between 1 and 4,000 pixels."));
        }
        ObjectNode missing = f.photoBody(hike, at(0));
        missing.remove("width");
        f.putPhoto(t, id, missing).andExpect(status().isBadRequest());
    }

    /** Owner decision 2026-12-21: the per-hike limit is a server setting, free 20 (every account until premium). */
    @Test
    void twentyFirstPhotoIs409() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID gone = f.photo(t, A, hike, at(0), 10, 10);
        ObjectNode del = f.photoBody(hike, at(1));
        del.put("deleted", true);
        clock.advance(2);
        f.putPhotoOk(t, gone, del);
        for (int i = 0; i < 20; i++) {
            f.photo(t, A, hike, at(0), 10, 10);
        }
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        f.putPhoto(t, id, f.photoBody(hike, at(0)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("You've added 20 photos, the most for a hike."));
        // A photo already on the hike can still be edited at the limit.
        clock.advance(1);
        UUID first = UUID.fromString(f.feed(t, "?since=0").get("photos").get(1).get("id").asText());
        ObjectNode edit = f.photoBody(hike, at(0));
        edit.put("description", "Edited");
        assertEquals("Edited", f.putPhotoOk(t, first, edit).get("description").asText());
    }

    @Test
    void uploadForSomeoneElsesIdIs409() throws Exception {
        String a = f.register(A);
        String b = f.register("b@example.com");
        UUID hike = f.hike(a, "FRIENDS", at(0));
        UUID id = f.photo(a, A, hike, at(0), 10, 10);
        UUID bHike = f.hike(b, "FRIENDS", at(0));
        f.upload(b, id, bHike, 10, 10)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("This photo id is already in use."));
        f.putPhoto(b, id, f.photoBody(bHike, at(0))).andExpect(status().isConflict());
    }

    @Test
    void uploadForTombstoneIs409() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = f.photo(t, A, hike, at(0), 10, 10);
        clock.advance(1);
        ObjectNode del = f.photoBody(hike, at(0));
        del.put("deleted", true);
        f.putPhotoOk(t, id, del);
        f.upload(t, id, hike, 10, 10).andExpect(status().isConflict());
    }

    @Test
    void olderWriteLoses() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        ObjectNode newer = f.photoBody(hike, at(0));
        newer.put("description", "newer");
        f.putPhotoOk(t, id, newer);
        ObjectNode older = f.photoBody(hike, at(-60));
        older.put("description", "older");
        JsonNode r = f.putPhotoOk(t, id, older);
        assertEquals("newer", r.get("description").asText());
        assertEquals(1, r.get("revision").asLong());
    }

    @Test
    void tombstoneIsFinal() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = f.photo(t, A, hike, at(0), 10, 10);
        clock.advance(1);
        ObjectNode del = f.photoBody(hike, at(0));
        del.put("deleted", true);
        f.putPhotoOk(t, id, del);
        clock.advance(1);
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        JsonNode again = f.putPhotoOk(t, id, f.photoBody(hike, at(0)));
        assertTrue(again.get("deleted").asBoolean());
        assertEquals("", again.get("description").asText());
        assertEquals(2, again.get("revision").asLong());
    }

    @Test
    void tombstoneNeedsNoFilesOrSize() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        ObjectNode del = f.photoBody(hike, at(0));
        del.put("deleted", true);
        del.remove("width");
        del.remove("height");
        assertTrue(f.putPhotoOk(t, UUID.randomUUID(), del).get("deleted").asBoolean());
    }

    @Test
    void changesPageBySince() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        for (int i = 0; i < 3; i++) {
            f.photo(t, A, hike, at(0), 10, 10);
        }
        JsonNode page = f.feed(t, "?since=1&limit=1");
        assertEquals(1, page.get("photos").size());
        assertEquals(2, page.get("photos").get(0).get("revision").asLong());
        assertEquals(2, page.get("next").asLong());
        assertTrue(page.get("hasMore").asBoolean());
        // Another account's photos never show in my feed.
        String b = f.register("b@example.com");
        assertEquals(0, f.feed(b, "?since=0").get("photos").size());
    }

    @Test
    void tombstoneScrubsAndDeletesBothObjects() throws Exception {
        String t = f.register(A);
        UUID me = f.userId(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = f.photo(t, A, hike, at(0), 400_000, 40_000);
        clock.advance(1);
        ObjectNode del = f.photoBody(hike, at(0));
        del.put("deleted", true);
        JsonNode tomb = f.putPhotoOk(t, id, del);
        assertTrue(tomb.get("deleted").asBoolean());
        assertEquals("", tomb.get("description").asText());
        assertTrue(tomb.get("pin").isNull());
        assertTrue(tomb.get("pinAlongM").isNull());
        assertTrue(tomb.get("takenAt").isNull());
        assertEquals(0, tomb.get("fullBytes").asLong());
        assertFalse(store.keys().contains(key(me, id, "full")));
        assertFalse(store.keys().contains(key(me, id, "thumb")));
        assertEquals(1, jdbc.queryForObject(
                "select count(*) from photo where pin is null and deleted_at is not null", Integer.class));
    }

    @Test
    void timesAreClampedToNow() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        f.plant(f.userId(A), id, 10, 10, clock.instant());
        ObjectNode b = f.photoBody(hike, at(3600));
        b.put("takenAt", at(7200).toString());
        JsonNode r = f.putPhotoOk(t, id, b);
        assertEquals(clock.instant().toString(), r.get("updatedAt").asText());
        assertEquals(clock.instant().toString(), r.get("takenAt").asText());
    }
}
