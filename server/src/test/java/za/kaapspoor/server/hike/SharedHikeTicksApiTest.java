package za.kaapspoor.server.hike;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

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
import org.springframework.http.MediaType;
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
import za.kaapspoor.server.photo.PhotoFixtures;
import za.kaapspoor.server.visit.VisitFixtures;

/**
 * Friends' hikes and "been here" together, with the settings the server ships: a hike is shown to a friend,
 * and the places it ticked, one of them beside the front door its line hides, are not shown to anyone.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class SharedHikeTicksApiTest {

    static final String HOME_HUT = "cape-town/hut-by-the-door";
    static final String FAR_HUT = "cape-town/hut-up-the-hill";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired Relations relations;

    PhotoFixtures f;
    VisitFixtures v;
    String owner;
    String friend;
    String stranger;
    UUID ownerId;
    UUID hike;
    UUID tickPhoto;

    @BeforeEach
    void aHikePastTwoHutsWithItsEndsHidden() throws Exception {
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
        v = new VisitFixtures(mvc, json, jdbc, store);
        owner = f.register("a@example.com");
        friend = f.register("b@example.com");
        stranger = f.register("c@example.com");
        ownerId = f.userId("a@example.com");
        relations.befriend(ownerId, f.userId("b@example.com"));
        v.landmark(HOME_HUT, "hut", 100, 10);
        v.landmark(FAR_HUT, "hut", 1500, 10);
        Instant now = clock.instant();
        UUID track = UUID.randomUUID();
        v.putTrack(owner, ownerId, track, now, new double[] {0, 0}, new double[] {1000, 0}, new double[] {3000, 0});
        hike = UUID.randomUUID();
        ObjectNode body = f.hikeBody("FRIENDS", now, true);
        body.put("trackId", track.toString());
        body.put("hideEnds", true);
        f.putHike(owner, hike, body).andExpect(status().isOk());
        UUID byHand = v.tick(owner, HOME_HUT, "PUBLIC", now);
        tickPhoto = v.visitPhoto(owner, ownerId, byHand, now, 10, 10);
    }

    @AfterEach
    void wipe() {
        clock.reset();
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private ResultActions as(String token, String path) throws Exception {
        return mvc.perform(get("/api/v1" + path).header("Authorization", "Bearer " + token));
    }

    private String body(String token, String path) throws Exception {
        return as(token, path).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private void reportsNothing(String token) throws Exception {
        ObjectNode report = json.createObjectNode();
        report.put("targetType", "PHOTO");
        report.put("targetId", tickPhoto.toString());
        report.put("reason", "OTHER");
        mvc.perform(post("/api/v1/content-reports").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(report)))
                .andExpect(status().isNotFound());
    }

    @Test
    void theOwnerHasBothTicksAndTheWholeLine() throws Exception {
        JsonNode ticks = v.feed(owner, "").get("visits");
        assertEquals(3, ticks.size());
        JsonNode line = json.readTree(body(owner, "/hikes/" + hike + "/shared")).get("line");
        assertEquals(VisitFixtures.lon(0), line.get(0).get(0).get(0).asDouble(), 1e-6);
        as(owner, "/photos/" + tickPhoto + "/file").andExpect(status().isOk());
    }

    @Test
    void aFriendGetsTheTrimmedLineAndNothingOfTheTicks() throws Exception {
        String shared = body(friend, "/hikes/" + hike + "/shared");
        JsonNode got = json.readTree(shared);
        for (JsonNode segment : got.get("line")) {
            for (JsonNode p : segment) {
                assertTrue(p.get(0).asDouble() > VisitFixtures.lon(299), "a point inside the hidden start: " + p);
                assertTrue(p.get(0).asDouble() < VisitFixtures.lon(2701), "a point inside the hidden end: " + p);
            }
        }
        assertTrue(got.get("line").size() > 0);
        assertEquals(0, got.get("photos").size());
        String list = body(friend, "/friends/hikes");
        assertTrue(list.contains(hike.toString()));
        for (String text : new String[] {shared, list}) {
            assertFalse(text.contains("hut-"), text);
            assertFalse(text.contains(tickPhoto.toString()), text);
            assertFalse(text.toLowerCase(java.util.Locale.ROOT).contains("visit"), text);
            assertFalse(text.contains("landmark"), text);
        }
        nothingOfTheTicks(friend);
    }

    @Test
    void aStrangerAndABlockedPersonGetNothing() throws Exception {
        as(stranger, "/hikes/" + hike + "/shared").andExpect(status().isNotFound());
        nothingOfTheTicks(stranger);
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())",
                ownerId, f.userId("b@example.com"));
        as(friend, "/hikes/" + hike + "/shared").andExpect(status().isNotFound());
        assertFalse(body(friend, "/friends/hikes").contains(hike.toString()));
        nothingOfTheTicks(friend);
    }

    private void nothingOfTheTicks(String token) throws Exception {
        assertEquals(0, v.feed(token, "").get("visits").size());
        assertEquals(0, f.feed(token, "").get("photos").size());
        as(token, "/photos/" + tickPhoto + "/file?size=thumb").andExpect(status().isNotFound());
        as(token, "/photos/" + tickPhoto + "/file?size=full").andExpect(status().isNotFound());
        reportsNothing(token);
    }
}
