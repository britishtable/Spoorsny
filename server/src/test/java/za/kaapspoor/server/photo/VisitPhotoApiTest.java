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
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.friends.Relations;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.visit.VisitFixtures;

/** Photos on a place ticked by hand. The limits are small here so the tests can reach them. */
@SpringBootTest(properties = {"kaapspoor.photos.per-hike-free=3", "kaapspoor.photos.account-bytes=1000"})
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class VisitPhotoApiTest {

    static final String A = "a@example.com";
    static final String B = "b@example.com";
    static final String HUT = "cape-town/the-hut";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired Relations relations;

    PhotoFixtures f;
    VisitFixtures v;
    String a;
    UUID me;

    @BeforeEach
    void clean() throws Exception {
        clock.reset();
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
        v = new VisitFixtures(mvc, json, jdbc, store);
        a = f.register(A);
        me = f.userId(A);
        v.landmark(HUT, "hut", 300, 400);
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

    /** A finished hike along a line that passes the hut, and the visit it ticked. */
    private UUID hikeVisit() throws Exception {
        UUID track = UUID.randomUUID();
        v.putTrack(a, me, track, at(0), new double[] {0, 400}, new double[] {2000, 400});
        UUID hike = UUID.randomUUID();
        ObjectNode b = f.hikeBody("FRIENDS", at(0), true);
        b.put("trackId", track.toString());
        f.putHike(a, hike, b).andExpect(status().isOk());
        return v.visitOf(hike, HUT);
    }

    @Test
    void aPhotoOnAByHandVisitIsStoredAndPinnedAtTheLandmark() throws Exception {
        UUID visit = v.tick(a, HUT, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        v.uploadForVisit(a, id, visit, 400, 40).andExpect(status().isOk());
        v.plant(me, id, 400, 40);

        String body = v.putPhoto(a, id, v.visitPhotoBody(visit, at(0))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode got = json.readTree(body);

        assertEquals(visit.toString(), got.get("visitId").asText());
        assertTrue(got.get("hikeId").isNull());
        assertEquals("The hut door", got.get("description").asText());
        // The server's pin, at the landmark: not the [1.5, 2.5] the phone sent, and no distance along a line.
        assertEquals(VisitFixtures.lon(300), got.get("pin").get(0).asDouble(), 1e-9);
        assertEquals(VisitFixtures.lat(400), got.get("pin").get(1).asDouble(), 1e-9);
        assertTrue(got.get("pinAlongM").isNull());
        assertEquals(0.0, jdbc.queryForObject("select ST_Distance(p.pin, l.location) from photo p, landmark l"
                + " where p.id = ? and l.id = ?", Double.class, id, HUT), 0.01);
        assertEquals(400, got.get("fullBytes").asLong());
        // It comes back in the photo changes with its parent, and its owner gets its file.
        JsonNode fed = f.feed(a, "").get("photos").get(0);
        assertEquals(visit.toString(), fed.get("visitId").asText());
        mvc.perform(get("/api/v1/photos/" + id + "/file").header("Authorization", "Bearer " + a))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value("https://media.test/get/" + key(me, id, "thumb")));
        // An edit keeps it there.
        ObjectNode edit = v.visitPhotoBody(visit, at(5));
        edit.put("description", "Better words");
        edit.putNull("pin");
        edit.putNull("pinAlongM");
        JsonNode edited = json.readTree(v.putPhoto(a, id, edit).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertEquals("Better words", edited.get("description").asText());
        assertEquals(VisitFixtures.lon(300), edited.get("pin").get(0).asDouble(), 1e-9);
    }

    @Test
    void neitherOrBothParentsIs400() throws Exception {
        UUID visit = v.tick(a, HUT, "FRIENDS", at(0));
        UUID hike = f.hike(a, "FRIENDS", at(0));
        String words = "A photo belongs to a hike or to a place you've ticked.";
        UUID id = UUID.randomUUID();
        v.plant(me, id, 10, 10);

        ObjectNode both = v.visitPhotoBody(visit, at(0));
        both.put("hikeId", hike.toString());
        v.putPhoto(a, id, both).andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value(words));
        ObjectNode neither = v.visitPhotoBody(visit, at(0));
        neither.putNull("visitId");
        v.putPhoto(a, id, neither).andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value(words));

        // The upload links ask the same.
        ObjectNode up = json.createObjectNode();
        up.put("fullBytes", 10);
        up.put("thumbBytes", 10);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/api/v1/photos/" + id + "/upload").header("Authorization", "Bearer " + a)
                        .contentType("application/json").content(json.writeValueAsString(up)))
                .andExpect(status().isBadRequest());
        assertEquals(0, jdbc.queryForObject("select count(*) from photo", Integer.class));
    }

    @Test
    void aHikesVisitTakesNoPhotos() throws Exception {
        UUID visit = hikeVisit();
        UUID id = UUID.randomUUID();
        v.plant(me, id, 10, 10);
        v.putPhoto(a, id, v.visitPhotoBody(visit, at(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Photos of a hike's places go on the hike."));
    }

    @Test
    void anUnknownOrForeignVisitIs409WithTheSameWords() throws Exception {
        String b = f.register(B);
        UUID theirs = v.tick(b, HUT, "PUBLIC", at(0));
        for (UUID visit : new UUID[] {UUID.randomUUID(), theirs}) {
            UUID id = UUID.randomUUID();
            v.plant(me, id, 10, 10);
            v.putPhoto(a, id, v.visitPhotoBody(visit, at(0)))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.detail").value("Tick the place first."));
        }
        // A tick that has been removed says so.
        UUID mine = v.tick(a, HUT, "FRIENDS", at(0));
        v.untick(a, mine, HUT, at(1));
        UUID id = UUID.randomUUID();
        v.plant(me, id, 10, 10);
        v.putPhoto(a, id, v.visitPhotoBody(mine, at(2)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("That tick has been removed."));
    }

    @Test
    void aFileThatIsNotAJpegIsRefusedOnAPlaceToo() throws Exception {
        UUID visit = v.tick(a, HUT, "FRIENDS", at(0));
        UUID id = UUID.randomUUID();
        v.plant(me, id, 10, 10);
        store.putHead(key(me, id, "full"), "<html>".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        v.putPhoto(a, id, v.visitPhotoBody(visit, at(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("That file isn't a photo."));
        assertTrue(store.keys().stream().noneMatch(k -> k.startsWith("photos/")));
    }

    @Test
    void theLimitCountsPerVisit() throws Exception {
        v.landmark("cape-town/the-cave", "cave", 900, 900);
        UUID hut = v.tick(a, HUT, "FRIENDS", at(0));
        UUID cave = v.tick(a, "cape-town/the-cave", "FRIENDS", at(0));
        for (int i = 0; i < 3; i++) {
            v.visitPhoto(a, me, hut, at(i), 10, 10);
        }
        UUID fourth = UUID.randomUUID();
        v.plant(me, fourth, 10, 10);
        v.putPhoto(a, fourth, v.visitPhotoBody(hut, at(5)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("A place can have at most 3 photos."));
        v.uploadForVisit(a, UUID.randomUUID(), hut, 10, 10)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("A place can have at most 3 photos."));
        // Another place has its own count, and so has a hike.
        v.visitPhoto(a, me, cave, at(6), 10, 10);
        v.uploadForVisit(a, UUID.randomUUID(), cave, 10, 10).andExpect(status().isOk());
        f.photo(a, A, f.hike(a, "FRIENDS", at(0)), at(7), 10, 10);
    }

    @Test
    void theAccountCapCountsVisitPhotosToo() throws Exception {
        UUID visit = v.tick(a, HUT, "FRIENDS", at(0));
        UUID hike = f.hike(a, "FRIENDS", at(0));
        v.visitPhoto(a, me, visit, at(0), 500, 100);
        f.photo(a, A, hike, at(0), 200, 100);
        String full = "Your photos fill the space an account can keep. Delete some to add more.";
        // 900 kept of 1,000: 101 more is refused, on a place or on a hike; 100 more fits.
        v.uploadForVisit(a, UUID.randomUUID(), visit, 51, 50)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.detail").value(full));
        f.upload(a, UUID.randomUUID(), hike, 51, 50)
                .andExpect(status().isConflict()).andExpect(jsonPath("$.detail").value(full));
        UUID over = UUID.randomUUID();
        v.plant(me, over, 60, 50);
        v.putPhoto(a, over, v.visitPhotoBody(visit, at(1)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.detail").value(full));
        v.visitPhoto(a, me, visit, at(2), 50, 50);
    }

    @Test
    void untickingTombstonesItsPhotosAndDeletesTheirFiles() throws Exception {
        UUID visit = v.tick(a, HUT, "FRIENDS", at(0));
        UUID[] ids = new UUID[3];
        for (int i = 0; i < 3; i++) {
            ids[i] = v.visitPhoto(a, me, visit, at(i), 10, 10);
        }
        // A photo on a hike is left alone.
        UUID hike = f.hike(a, "FRIENDS", at(0));
        UUID onHike = f.photo(a, A, hike, at(0), 10, 10);
        assertEquals(8, store.keys().size());

        v.untick(a, visit, HUT, at(10));

        JsonNode fed = f.feed(a, "?since=4");
        assertEquals(3, fed.get("photos").size());
        Set<Long> revisions = new HashSet<>();
        for (JsonNode p : fed.get("photos")) {
            assertTrue(p.get("deleted").asBoolean());
            assertEquals("", p.get("description").asText());
            assertTrue(p.get("pin").isNull());
            revisions.add(p.get("revision").asLong());
        }
        assertEquals(Set.of(5L, 6L, 7L), revisions);
        assertEquals(Set.of(key(me, onHike, "full"), key(me, onHike, "thumb")), store.keys());
        for (UUID id : ids) {
            mvc.perform(get("/api/v1/photos/" + id + "/file").header("Authorization", "Bearer " + a))
                    .andExpect(status().isNotFound());
        }
    }

    @Test
    void aPhotoCannotMoveFromAHikeToAVisit() throws Exception {
        UUID visit = v.tick(a, HUT, "FRIENDS", at(0));
        UUID hike = f.hike(a, "FRIENDS", at(0));
        UUID onHike = f.photo(a, A, hike, at(0), 10, 10);
        v.putPhoto(a, onHike, v.visitPhotoBody(visit, at(1)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A photo stays where it was added."));
        // Nor the other way.
        UUID onVisit = v.visitPhoto(a, me, visit, at(0), 10, 10);
        f.putPhoto(a, onVisit, f.photoBody(hike, at(1)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A photo stays where it was added."));
        assertEquals(visit, jdbc.queryForObject("select visit_id from photo where id = ?", UUID.class, onVisit));
        assertEquals(hike, jdbc.queryForObject("select hike_id from photo where id = ?", UUID.class, onHike));
    }

    @Test
    void onlyTheOwnerGetsAVisitPhotosFile() throws Exception {
        String b = f.register(B);
        relations.befriend(me, f.userId(B));
        UUID visit = v.tick(a, HUT, "PUBLIC", at(0));
        UUID id = v.visitPhoto(a, me, visit, at(0), 10, 10);

        // As the server ships, photos are shared and visits are not: a friend gets a 404, never a 403.
        mvc.perform(get("/api/v1/photos/" + id + "/file").header("Authorization", "Bearer " + b))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/photos/" + id + "/file").header("Authorization", "Bearer " + a))
                .andExpect(status().isOk());
        // Nor is it in anyone else's changes.
        assertFalse(f.feed(b, "").get("photos").elements().hasNext());
    }
}
