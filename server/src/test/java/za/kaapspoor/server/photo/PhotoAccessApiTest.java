package za.kaapspoor.server.photo;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.photo.PhotoFixtures.key;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.HashSet;
import java.util.Set;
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
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.friends.Relations;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

/** Who gets a photo's files: whoever may see its hike. The setting that switches this off is in PhotoSettingsApiTest. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class PhotoAccessApiTest {

    static final String A = "a@example.com";
    static final String B = "b@example.com";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired Relations relations;

    PhotoFixtures f;
    String a;
    String b;

    @BeforeEach
    void clean() throws Exception {
        clock.reset();
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
        a = f.register(A);
        b = f.register(B);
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

    private ResultActions file(String token, UUID photo, String size) throws Exception {
        return mvc.perform(get("/api/v1/photos/" + photo + "/file" + (size == null ? "" : "?size=" + size))
                .header("Authorization", "Bearer " + token));
    }

    private UUID photoOnHike(String visibility) throws Exception {
        UUID hike = f.hike(a, visibility, at(0));
        return f.photo(a, A, hike, at(0), 10, 10);
    }

    private void befriend() {
        relations.befriend(f.userId(A), f.userId(B));
    }

    private void block(String blocker, String blocked) {
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())",
                f.userId(blocker), f.userId(blocked));
    }

    @Test
    void ownerGetsBothSizes() throws Exception {
        UUID id = photoOnHike("PRIVATE");
        file(a, id, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("https://media.test/get/" + key(f.userId(A), id, "thumb")));
        file(a, id, "thumb").andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("https://media.test/get/" + key(f.userId(A), id, "thumb")));
        file(a, id, "full").andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("https://media.test/get/" + key(f.userId(A), id, "full")));
    }

    @Test
    void friendSeesFriendsHikePhoto() throws Exception {
        UUID id = photoOnHike("FRIENDS");
        befriend();
        file(b, id, "full").andExpect(status().isOk());
    }

    @Test
    void strangerDoesNotSeeFriendsHikePhoto() throws Exception {
        UUID id = photoOnHike("FRIENDS");
        file(b, id, "full").andExpect(status().isNotFound());
    }

    @Test
    void anUnverifiedAccountGetsNoLinkToAnyoneElsesPhotoAndLearnsNothing() throws Exception {
        UUID shared = photoOnHike("PUBLIC");
        UUID justMe = photoOnHike("PRIVATE");
        String d = f.registerUnverified("d@example.com");
        // The same answer for a photo it could otherwise see, one it could not, and one that never was.
        for (UUID id : new UUID[] {shared, justMe, UUID.randomUUID()}) {
            file(d, id, "thumb").andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.detail").value(za.kaapspoor.server.account.Verification.NOT_VERIFIED));
        }
        jdbc.update("update app_user set email_verified = true where email = 'd@example.com'");
        file(d, shared, "thumb").andExpect(status().isOk());
        file(d, justMe, "thumb").andExpect(status().isNotFound());
    }

    @Test
    void anOwnerGetsTheirOwnPhotoWhateverTheirAccountsState() throws Exception {
        UUID id = photoOnHike("PRIVATE");
        jdbc.update("update app_user set email_verified = false where id = ?", f.userId(A));
        file(a, id, "full").andExpect(status().isOk());
    }

    @Test
    void strangerSeesEveryoneHikePhoto() throws Exception {
        UUID id = photoOnHike("PUBLIC");
        file(b, id, "thumb").andExpect(status().isOk());
    }

    @Test
    void nobodyElseSeesJustMePhoto() throws Exception {
        UUID id = photoOnHike("PRIVATE");
        befriend();
        file(b, id, "thumb").andExpect(status().isNotFound());
    }

    @Test
    void unfinishedHikesPhotosAreOwnerOnly() throws Exception {
        UUID hike = UUID.randomUUID();
        ObjectNode body = f.hikeBody("FRIENDS", at(0), false);
        body.put("startedAt", at(-600).toString());
        f.putHike(a, hike, body).andExpect(status().isOk());
        UUID id = f.photo(a, A, hike, at(0), 10, 10);
        befriend();
        file(b, id, "thumb").andExpect(status().isNotFound());
        file(a, id, "thumb").andExpect(status().isOk());
    }

    @Test
    void blockByOwnerHidesIt() throws Exception {
        UUID id = photoOnHike("PUBLIC");
        block(A, B);
        file(b, id, "thumb").andExpect(status().isNotFound());
    }

    @Test
    void blockByViewerHidesIt() throws Exception {
        UUID id = photoOnHike("PUBLIC");
        block(B, A);
        file(b, id, "thumb").andExpect(status().isNotFound());
    }

    @Test
    void hiddenHikesPhotosAreOwnerOnly() throws Exception {
        UUID id = photoOnHike("FRIENDS");
        befriend();
        jdbc.update("update hike set hidden_at = now()");
        file(b, id, "thumb").andExpect(status().isNotFound());
        file(a, id, "thumb").andExpect(status().isOk());
    }

    @Test
    void anAdminHiddenPhotoIsOwnerOnly() throws Exception {
        UUID id = photoOnHike("PUBLIC");
        befriend();
        file(b, id, "thumb").andExpect(status().isOk());
        jdbc.update("update photo set hidden_at = now() where id = ?", id);
        file(b, id, "thumb").andExpect(status().isNotFound());
        file(b, id, "full").andExpect(status().isNotFound());
        file(a, id, "full").andExpect(status().isOk());
    }

    @Test
    void hiddenOwnersPhotosAreOwnerOnly() throws Exception {
        UUID id = photoOnHike("PUBLIC");
        jdbc.update("update app_user set hidden_at = now() where id = ?", f.userId(A));
        file(b, id, "thumb").andExpect(status().isNotFound());
        file(a, id, "thumb").andExpect(status().isOk());
    }

    @Test
    void makingTheHikeJustMeStopsNewLinks() throws Exception {
        UUID id = photoOnHike("FRIENDS");
        befriend();
        file(b, id, "full").andExpect(status().isOk());
        jdbc.update("update hike set visibility = 'PRIVATE'");
        file(b, id, "full").andExpect(status().isNotFound());
        file(b, id, "thumb").andExpect(status().isNotFound());
    }

    @Test
    void endingTheFriendshipStopsNewLinks() throws Exception {
        UUID id = photoOnHike("FRIENDS");
        befriend();
        file(b, id, "thumb").andExpect(status().isOk());
        jdbc.update("delete from friendship");
        file(b, id, "thumb").andExpect(status().isNotFound());
    }

    @Test
    void deletedPhotoIs404ForEveryone() throws Exception {
        UUID hike = f.hike(a, "PUBLIC", at(0));
        UUID id = f.photo(a, A, hike, at(0), 10, 10);
        clock.advance(1);
        ObjectNode del = f.photoBody(hike, at(0));
        del.put("deleted", true);
        f.putPhotoOk(a, id, del);
        file(a, id, "thumb").andExpect(status().isNotFound());
        file(b, id, "thumb").andExpect(status().isNotFound());
    }

    @Test
    void badSizeIs400() throws Exception {
        UUID id = photoOnHike("PRIVATE");
        file(a, id, "huge").andExpect(status().isBadRequest());
    }

    @Test
    void unknownIdIs404() throws Exception {
        file(a, UUID.randomUUID(), "thumb").andExpect(status().isNotFound());
    }

    @Test
    void hikeTombstoneTombstonesItsPhotos() throws Exception {
        UUID hike = f.hike(a, "FRIENDS", at(0));
        UUID me = f.userId(A);
        UUID[] ids = new UUID[3];
        for (int i = 0; i < 3; i++) {
            ids[i] = f.photo(a, A, hike, at(0), 10, 10);
        }
        clock.advance(1);
        f.deleteHike(a, hike, at(0));
        JsonNode photos = f.feed(a, "?since=3").get("photos");
        assertEquals(3, photos.size());
        Set<Long> revisions = new HashSet<>();
        for (JsonNode p : photos) {
            assertTrue(p.get("deleted").asBoolean());
            assertEquals("", p.get("description").asText());
            assertTrue(p.get("pin").isNull());
            revisions.add(p.get("revision").asLong());
        }
        assertEquals(Set.of(4L, 5L, 6L), revisions);
        for (UUID id : ids) {
            assertFalse(store.keys().contains(key(me, id, "full")));
            assertFalse(store.keys().contains(key(me, id, "thumb")));
        }
        // Deleting the tombstoned hike again changes nothing.
        clock.advance(1);
        f.deleteHike(a, hike, at(0));
        assertEquals(0, f.feed(a, "?since=6").get("photos").size());
    }

    @Test
    void hikeTombstoneAcrossAPageBoundaryLosesNothing() throws Exception {
        UUID hike = f.hike(a, "FRIENDS", at(0));
        for (int i = 0; i < 3; i++) {
            f.photo(a, A, hike, at(0), 10, 10);
        }
        long before = f.feed(a, "?since=0").get("next").asLong();
        clock.advance(1);
        f.deleteHike(a, hike, at(0));
        JsonNode first = f.feed(a, "?since=" + before + "&limit=2");
        assertEquals(2, first.get("photos").size());
        assertTrue(first.get("hasMore").asBoolean());
        JsonNode second = f.feed(a, "?since=" + first.get("next").asLong() + "&limit=2");
        assertEquals(1, second.get("photos").size());
        assertFalse(second.get("hasMore").asBoolean());
        Set<String> seen = new HashSet<>();
        first.get("photos").forEach(p -> seen.add(p.get("id").asText()));
        second.get("photos").forEach(p -> seen.add(p.get("id").asText()));
        assertEquals(3, seen.size());
    }
}
