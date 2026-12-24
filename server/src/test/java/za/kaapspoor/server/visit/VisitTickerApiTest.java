package za.kaapspoor.server.visit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTimeout;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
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
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/** The test line runs 2 km due east from the origin; landmarks sit at measured distances north of it. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class VisitTickerApiTest {

    static final String A = "a@example.com";
    static final String B = "b@example.com";
    static final double[] START = {0, 0};
    static final double[] END = {2000, 0};

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired VisitTicker ticker;
    @Autowired PlatformTransactionManager txManager;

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

    private ObjectNode hikeBody(UUID track, Instant at, boolean finished) {
        ObjectNode b = f.hikeBody("FRIENDS", at, finished);
        b.put("trackId", track.toString());
        return b;
    }

    /** A track along the test line, then a finished hike that follows it. */
    private UUID finishedHike() throws Exception {
        UUID track = UUID.randomUUID();
        v.putTrack(a, me, track, at(0), START, END);
        UUID hike = UUID.randomUUID();
        f.putHike(a, hike, hikeBody(track, at(0), true)).andExpect(status().isOk());
        return hike;
    }

    private UUID trackOf(UUID hike) {
        return jdbc.queryForObject("select track_id from hike where id = ?", UUID.class, hike);
    }

    @Test
    void aHutThirtyMetresOffIsTicked() throws Exception {
        v.landmark("cape-town/near-hut", "hut", 1000, 30);
        UUID hike = finishedHike();

        assertEquals(List.of("cape-town/near-hut"), v.tickedBy(hike));
        JsonNode visit = v.feed(a, "").get("visits").get(0);
        assertEquals("cape-town/near-hut", visit.get("landmarkId").asText());
        assertEquals(hike.toString(), visit.get("hikeId").asText());
        // Its date and who sees it are the hike's, so it carries neither.
        assertTrue(visit.get("visitedOn").isNull());
        assertTrue(visit.get("visibility").isNull());
        assertEquals("", visit.get("description").asText());
        assertFalse(visit.get("deleted").asBoolean());
        assertEquals(1, visit.get("revision").asLong());
    }

    @Test
    void aHutEightyMetresOffIsNot() throws Exception {
        v.landmark("cape-town/far-hut", "hut", 1000, 80);
        assertEquals(List.of(), v.tickedBy(finishedHike()));
    }

    @Test
    void aPeakEightyMetresOffIs() throws Exception {
        v.landmark("cape-town/a-peak", "peak", 1000, 80);
        v.landmark("cape-town/a-view", "viewpoint", 1500, -80);
        assertEquals(List.of("cape-town/a-peak", "cape-town/a-view"), v.tickedBy(finishedHike()));
    }

    @Test
    void aViewpointAHundredAndTwentyMetresOffIsNot() throws Exception {
        v.landmark("cape-town/far-view", "viewpoint", 1000, 120);
        v.landmark("cape-town/far-peak", "peak", 1500, -120);
        assertEquals(List.of(), v.tickedBy(finishedHike()));
    }

    @Test
    void trailheadsAndRetiredLandmarksAreNeverTicked() throws Exception {
        v.landmark("cape-town/car-park", "trailhead", 5, 5);
        v.landmark("cape-town/old-hut", "hut", 1000, 10);
        v.retire("cape-town/old-hut");
        v.landmark("cape-town/hut", "hut", 1200, 10);

        assertEquals(List.of("cape-town/hut"), v.tickedBy(finishedHike()));
    }

    @Test
    void aLandmarkRetiredLaterKeepsTheVisitsItHas() throws Exception {
        v.landmark("cape-town/hut", "hut", 1000, 10);
        UUID hike = finishedHike();
        long revision = v.revisionOf(v.visitOf(hike, "cape-town/hut"));
        v.retire("cape-town/hut");

        ObjectNode again = hikeBody(trackOf(hike), at(60), true);
        again.put("title", "Renamed");
        f.putHike(a, hike, again).andExpect(status().isOk());

        assertEquals(List.of("cape-town/hut"), v.tickedBy(hike));
        assertEquals(revision, v.revisionOf(v.visitOf(hike, "cape-town/hut")));
    }

    @Test
    void anUnfinishedHikeTicksNothing() throws Exception {
        v.landmark("cape-town/hut", "hut", 1000, 10);
        UUID track = UUID.randomUUID();
        v.putTrack(a, me, track, at(0), START, END);
        UUID hike = UUID.randomUUID();
        f.putHike(a, hike, hikeBody(track, at(0), false)).andExpect(status().isOk());
        assertEquals(List.of(), v.tickedBy(hike));

        // Finishing it ticks.
        f.putHike(a, hike, hikeBody(track, at(60), true)).andExpect(status().isOk());
        assertEquals(List.of("cape-town/hut"), v.tickedBy(hike));
    }

    @Test
    void aHikeWithNoTrackTicksNothing() throws Exception {
        v.landmark("cape-town/hut", "hut", 1000, 10);
        UUID hike = f.hike(a, "FRIENDS", at(0));
        assertEquals(List.of(), v.tickedBy(hike));
    }

    @Test
    void theTrackArrivingAfterTheHikeTicks() throws Exception {
        v.landmark("cape-town/hut", "hut", 1000, 10);
        UUID track = UUID.randomUUID();
        UUID hike = UUID.randomUUID();
        f.putHike(a, hike, hikeBody(track, at(0), true)).andExpect(status().isOk());
        assertEquals(List.of(), v.tickedBy(hike));

        v.putTrack(a, me, track, at(1), START, END);

        assertEquals(List.of("cape-town/hut"), v.tickedBy(hike));
    }

    @Test
    void trackOfAnotherUserTicksNothing() throws Exception {
        v.landmark("cape-town/hut", "hut", 1000, 10);
        UUID track = UUID.randomUUID();
        v.putTrack(a, me, track, at(0), START, END);
        String b = f.register(B);
        UUID other = f.userId(B);
        UUID hike = f.hike(b, "FRIENDS", at(0));
        // The API refuses a track that is someone else's, so the id is put there directly.
        ObjectNode named = hikeBody(track, at(1), true);
        f.putHike(b, hike, named).andExpect(status().isBadRequest());
        jdbc.update("update hike set track_id = ? where id = ?", track, hike);

        new TransactionTemplate(txManager).executeWithoutResult(s -> ticker.retick(other, hike));
        assertEquals(List.of(), v.tickedBy(hike));
        assertEquals(0, v.feed(b, "").get("visits").size());

        // Nor does A's own write of the track tick B's hike.
        v.putTrack(a, me, track, at(2), START, END);
        assertEquals(List.of(), v.tickedBy(hike));
        assertEquals(0, jdbc.queryForObject("select count(*) from visit", Integer.class));
    }

    @Test
    void aNewLineReticks() throws Exception {
        v.landmark("cape-town/stays", "hut", 500, 10);
        v.landmark("cape-town/leaves", "hut", 1800, 10);
        v.landmark("cape-town/arrives", "hut", 500, 900);
        UUID hike = finishedHike();
        assertEquals(List.of("cape-town/leaves", "cape-town/stays"), v.tickedBy(hike));
        long stays = v.revisionOf(v.visitOf(hike, "cape-town/stays"));
        long leaves = v.revisionOf(v.visitOf(hike, "cape-town/leaves"));

        // The line now turns north at 500 m east instead of carrying on.
        v.putTrack(a, me, trackOf(hike), at(60), START, new double[] {500, 0}, new double[] {500, 1000});

        assertEquals(List.of("cape-town/arrives", "cape-town/stays"), v.tickedBy(hike));
        assertEquals(stays, v.revisionOf(v.visitOf(hike, "cape-town/stays")));
        long gone = v.revisionOf(v.visitOf(hike, "cape-town/leaves"));
        long arrived = v.revisionOf(v.visitOf(hike, "cape-town/arrives"));
        assertTrue(gone > leaves && arrived > leaves);
        assertNotEquals(gone, arrived);
        // The one that left is a tombstone, but nobody unticked it.
        assertFalse(jdbc.queryForObject("select unticked from visit where id = ?", Boolean.class,
                v.visitOf(hike, "cape-town/leaves")));
        JsonNode changed = v.feed(a, "?since=" + Math.max(stays, leaves));
        assertEquals(2, changed.get("visits").size());
    }

    @Test
    void anUntickIsRemembered() throws Exception {
        v.landmark("cape-town/hut", "hut", 1000, 10);
        v.landmark("cape-town/cave", "cave", 1500, 10);
        UUID hike = finishedHike();
        UUID visit = v.visitOf(hike, "cape-town/hut");

        JsonNode gone = v.untick(a, visit, "cape-town/hut", at(1));
        assertTrue(gone.get("deleted").asBoolean());
        assertEquals(hike.toString(), gone.get("hikeId").asText());
        assertEquals(List.of("cape-town/cave"), v.tickedBy(hike));

        // Writing the hike again, and its track, works the ticks out again: the untick stands.
        ObjectNode again = hikeBody(trackOf(hike), at(60), true);
        again.put("title", "Renamed");
        f.putHike(a, hike, again).andExpect(status().isOk());
        v.putTrack(a, me, trackOf(hike), at(61), START, END);
        assertEquals(List.of("cape-town/cave"), v.tickedBy(hike));
        // The hike itself is untouched.
        assertTrue(jdbc.queryForObject("select deleted_at is null from hike where id = ?", Boolean.class, hike));
        // Unticking twice changes nothing.
        long revision = v.revisionOf(visit);
        v.untick(a, visit, "cape-town/hut", at(62));
        assertEquals(revision, v.revisionOf(visit));
    }

    @Test
    void aLandmarkThatComesBackIsTickedAgain() throws Exception {
        v.landmark("cape-town/hut", "hut", 1800, 10);
        UUID hike = finishedHike();
        UUID visit = v.visitOf(hike, "cape-town/hut");

        v.putTrack(a, me, trackOf(hike), at(60), START, new double[] {500, 0});
        assertEquals(List.of(), v.tickedBy(hike));
        v.putTrack(a, me, trackOf(hike), at(120), START, END);

        assertEquals(List.of("cape-town/hut"), v.tickedBy(hike));
        // The same visit, alive again under a new revision.
        assertEquals(visit, v.visitOf(hike, "cape-town/hut"));
        assertEquals(3, v.revisionOf(visit));
    }

    @Test
    void deletingTheHikeTombstonesItsVisits() throws Exception {
        v.landmark("cape-town/one", "hut", 500, 10);
        v.landmark("cape-town/two", "hut", 1000, 10);
        v.landmark("cape-town/three", "hut", 1500, 10);
        UUID hike = finishedHike();
        assertEquals(3, v.tickedBy(hike).size());

        f.deleteHike(a, hike, at(60));

        assertEquals(List.of(), v.tickedBy(hike));
        assertEquals(3, jdbc.queryForObject("select count(distinct revision) from visit where hike_id = ?"
                + " and deleted_at is not null and revision > 3", Integer.class, hike));
        // A page boundary through them loses none.
        Set<String> seen = new HashSet<>();
        long since = 3;
        for (int page = 0; page < 3; page++) {
            JsonNode got = v.feed(a, "?limit=1&since=" + since);
            assertEquals(1, got.get("visits").size());
            assertTrue(got.get("visits").get(0).get("deleted").asBoolean());
            seen.add(got.get("visits").get(0).get("landmarkId").asText());
            since = got.get("next").asLong();
            assertEquals(page < 2, got.get("hasMore").asBoolean());
        }
        assertEquals(Set.of("cape-town/one", "cape-town/two", "cape-town/three"), seen);
    }

    @Test
    void deletingTheTrackTakesTheTicksWithIt() throws Exception {
        v.landmark("cape-town/hut", "hut", 1000, 10);
        UUID hike = finishedHike();
        ObjectNode gone = v.trackBody(at(60), START, END);
        gone.put("deleted", true);
        v.putTrack(a, me, trackOf(hike), gone);
        assertEquals(List.of(), v.tickedBy(hike));
    }

    @Test
    void aHikeVisitRefusesAnEdit() throws Exception {
        v.landmark("cape-town/hut", "hut", 1000, 10);
        UUID hike = finishedHike();
        UUID visit = v.visitOf(hike, "cape-town/hut");

        v.putVisit(a, visit, v.visitBody("cape-town/hut", "2019", at(1)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail")
                        .value("This place was ticked by your hike. Remove the tick, or tick it yourself."));
        assertEquals(List.of("cape-town/hut"), v.tickedBy(hike));
        // Ticking it by hand as well is allowed: the hike's visit and the hand's are two visits.
        v.tick(a, "cape-town/hut", "PRIVATE", at(2));
        assertEquals(2, jdbc.queryForObject("select count(*) from visit where user_id = ? and deleted_at is null",
                Integer.class, me));
    }

    @Test
    void tickingAHundredLandmarksIsOneQuery() throws Exception {
        for (int i = 0; i < 100; i++) {
            v.landmark("cape-town/cairn-" + i, "place", 10 + i * 19, 5);
        }
        v.landmark("cape-town/far", "place", 1000, 400);
        UUID track = UUID.randomUUID();
        v.putTrack(a, me, track, at(0), START, END);
        UUID hike = UUID.randomUUID();

        assertTimeout(Duration.ofSeconds(2),
                () -> f.putHike(a, hike, hikeBody(track, at(0), true)).andExpect(status().isOk()));

        assertEquals(100, v.tickedBy(hike).size());
        assertEquals(100, jdbc.queryForObject("select count(distinct revision) from visit where hike_id = ?",
                Integer.class, hike));
    }
}
