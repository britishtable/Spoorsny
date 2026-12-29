package za.kaapspoor.server.visit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.friends.Relations;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/**
 * The rule friends will get with plan 5c, behind its setting: off by default (VisitAccessSwitchedOffTest).
 * Every case is asked twice, of canView and of the list condition, so the two can never disagree.
 */
@SpringBootTest(properties = "kaapspoor.visits.shared=true")
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class VisitAccessTest {

    static final String A = "a@example.com";
    static final String B = "b@example.com";
    static final String HUT = "cape-town/the-hut";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired NamedParameterJdbcTemplate named;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired Relations relations;
    @Autowired VisitAccess access;

    PhotoFixtures f;
    VisitFixtures v;
    String a;
    UUID owner;
    UUID other;

    @BeforeEach
    void clean() throws Exception {
        clock.reset();
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
        v = new VisitFixtures(mvc, json, jdbc, store);
        a = f.register(A);
        f.register(B);
        owner = f.userId(A);
        other = f.userId(B);
        // A kilometre along the test line: outside both hidden ends.
        v.landmark(HUT, "hut", 1000, 10);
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

    private void befriend() {
        relations.befriend(owner, other);
    }

    private void block(UUID blocker, UUID blocked) {
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", blocker, blocked);
    }

    /** A finished hike along the 2 km test line, shared as given; returns the hike. */
    private UUID hike(String visibility) throws Exception {
        UUID track = UUID.randomUUID();
        v.putTrack(a, owner, track, at(0), new double[] {0, 0}, new double[] {2000, 0});
        UUID hike = UUID.randomUUID();
        ObjectNode b = f.hikeBody(visibility, at(0), true);
        b.put("trackId", track.toString());
        f.putHike(a, hike, b).andExpect(status().isOk());
        return hike;
    }

    /** Whether the viewer may see the visit: asked of canView and of the list condition, which must agree. */
    private boolean sees(UUID viewer, UUID visit) {
        boolean one = access.canView(viewer, visit);
        for (String sql : new String[] {VisitAccess.visibleSql(), access.listSql()}) {
            List<UUID> listed = named.queryForList("select v.id from visit v join app_user u on u.id = v.user_id"
                    + " left join hike h on h.id = v.hike_id where v.id = :id and " + sql,
                    Map.of("id", visit, "me", viewer), UUID.class);
            assertEquals(one, !listed.isEmpty(), "canView and the list condition disagree");
        }
        return one;
    }

    @Test
    void ownerAlwaysSeesOwn() throws Exception {
        UUID byHand = v.tick(a, HUT, "PRIVATE", at(0));
        UUID fromHike = v.visitOf(hike("PRIVATE"), HUT);
        assertTrue(sees(owner, byHand));
        assertTrue(sees(owner, fromHike));
        // Hidden by a moderator, it is still its owner's.
        jdbc.update("update visit set hidden_at = now()");
        jdbc.update("update hike set hidden_at = now()");
        assertTrue(sees(owner, byHand));
        assertTrue(sees(owner, fromHike));
    }

    @Test
    void byHandFollowsItsOwnVisibility() throws Exception {
        UUID visit = v.tick(a, HUT, "PRIVATE", at(0));
        assertFalse(sees(other, visit));
        befriend();
        assertFalse(sees(other, visit), "Just me, even to a friend");

        jdbc.update("update visit set visibility = 'FRIENDS'");
        assertTrue(sees(other, visit), "Friends: a friend");
        jdbc.update("delete from friendship");
        assertFalse(sees(other, visit), "Friends: a stranger");

        jdbc.update("update visit set visibility = 'PUBLIC'");
        assertTrue(sees(other, visit), "Everyone: a stranger");
    }

    @Test
    void hikeVisitFollowsItsHike() throws Exception {
        UUID hike = hike("FRIENDS");
        UUID visit = v.visitOf(hike, HUT);
        assertFalse(sees(other, visit), "Friends: a stranger");
        befriend();
        assertTrue(sees(other, visit), "Friends: a friend");
        jdbc.update("delete from friendship");
        jdbc.update("update hike set visibility = 'PUBLIC'");
        assertTrue(sees(other, visit), "Everyone: a stranger");
    }

    @Test
    void makingTheHikePrivateHidesItsVisitsAtOnce() throws Exception {
        UUID hike = hike("FRIENDS");
        UUID visit = v.visitOf(hike, HUT);
        befriend();
        assertTrue(sees(other, visit));
        long revision = v.revisionOf(visit);
        Instant received = jdbc.queryForObject("select received_at from visit where id = ?",
                java.sql.Timestamp.class, visit).toInstant();

        ObjectNode b = f.hikeBody("PRIVATE", at(60), true);
        b.put("trackId", jdbc.queryForObject("select track_id from hike where id = ?", UUID.class, hike).toString());
        f.putHike(a, hike, b).andExpect(status().isOk());

        assertFalse(sees(other, visit));
        assertTrue(sees(owner, visit));
        // No visit row changed: the visit reads its hike's visibility each time.
        assertEquals(revision, v.revisionOf(visit));
        assertEquals(received, jdbc.queryForObject("select received_at from visit where id = ?",
                java.sql.Timestamp.class, visit).toInstant());
    }

    @Test
    void unfinishedHikesVisitsAreOwnerOnly() throws Exception {
        UUID visit = v.visitOf(hike("PUBLIC"), HUT);
        befriend();
        // Cannot arise through the API (an unfinished hike ticks nothing), so it is set directly.
        jdbc.update("update hike set finished_at = null");
        assertFalse(sees(other, visit));
        assertTrue(sees(owner, visit));
    }

    @Test
    void blockByOwnerHidesIt() throws Exception {
        UUID byHand = v.tick(a, HUT, "PUBLIC", at(0));
        UUID fromHike = v.visitOf(hike("PUBLIC"), HUT);
        block(owner, other);
        assertFalse(sees(other, byHand));
        assertFalse(sees(other, fromHike));
    }

    @Test
    void blockByViewerHidesIt() throws Exception {
        UUID byHand = v.tick(a, HUT, "PUBLIC", at(0));
        UUID fromHike = v.visitOf(hike("PUBLIC"), HUT);
        block(other, owner);
        assertFalse(sees(other, byHand));
        assertFalse(sees(other, fromHike));
    }

    @Test
    void hiddenHikeOrPersonHidesIt() throws Exception {
        UUID byHand = v.tick(a, HUT, "PUBLIC", at(0));
        UUID fromHike = v.visitOf(hike("PUBLIC"), HUT);
        assertTrue(sees(other, byHand));
        assertTrue(sees(other, fromHike));

        jdbc.update("update hike set hidden_at = now()");
        assertFalse(sees(other, fromHike), "a hidden hike");
        assertTrue(sees(other, byHand), "the by-hand visit is not the hike's");
        jdbc.update("update hike set hidden_at = null");

        jdbc.update("update visit set hidden_at = now() where id = ?", byHand);
        assertFalse(sees(other, byHand), "a hidden visit");
        assertTrue(sees(other, fromHike));
        jdbc.update("update visit set hidden_at = null");

        jdbc.update("update app_user set hidden_at = now() where id = ?", owner);
        assertFalse(sees(other, byHand), "a hidden person");
        assertFalse(sees(other, fromHike), "a hidden person");
    }

    @Test
    void deletedIsNeverSeen() throws Exception {
        UUID byHand = v.tick(a, HUT, "PUBLIC", at(0));
        UUID hike = hike("PUBLIC");
        UUID fromHike = v.visitOf(hike, HUT);

        v.untick(a, byHand, HUT, at(1));
        assertFalse(sees(other, byHand));
        assertFalse(sees(owner, byHand));

        f.deleteHike(a, hike, at(2));
        assertFalse(sees(other, fromHike));
        assertFalse(sees(owner, fromHike));
        assertFalse(sees(other, UUID.randomUUID()), "an unknown id");
    }

    @Test
    void aDeletedAccountsVisitsAreNeverSeen() throws Exception {
        UUID byHand = v.tick(a, HUT, "PUBLIC", at(0));
        jdbc.update("update app_user set deleted_at = now() where id = ?", owner);
        assertFalse(sees(other, byHand));
    }

    @Test
    void aVisitInsideAHiddenEndIsOwnerOnly() throws Exception {
        v.landmark("cape-town/by-the-gate", "hut", 120, 0);   // 120 m from the track's first point
        v.landmark("cape-town/by-the-car", "hut", 1900, 20);  // 100 m from its last
        v.landmark("cape-town/past-the-gate", "hut", 400, 0); // past the 300 m promised, inside the zone all the same
        v.landmark("cape-town/along", "hut", 1000, 0);        // halfway
        UUID hike = hike("FRIENDS");
        befriend();
        UUID gate = v.visitOf(hike, "cape-town/by-the-gate");
        UUID car = v.visitOf(hike, "cape-town/by-the-car");
        UUID along = v.visitOf(hike, "cape-town/along");

        // Its hiker has asked for the ends to be hidden: they are not unless asked.
        assertFalse(jdbc.queryForObject("select hide_ends from hike where id = ?", Boolean.class, hike));
        jdbc.update("update hike set hide_ends = true where id = ?", hike);
        assertFalse(sees(other, gate));
        assertFalse(sees(other, car));
        assertFalse(sees(other, v.visitOf(hike, "cape-town/past-the-gate")));
        assertTrue(sees(other, along));
        assertTrue(sees(owner, gate));

        // Without its zones nothing is known to be outside them.
        jdbc.update("update track set start_zone_id = null");
        assertFalse(sees(other, along));
        assertTrue(sees(owner, along));

        jdbc.update("update hike set hide_ends = false");
        assertTrue(sees(other, gate));
        assertTrue(sees(other, car));
        assertTrue(sees(other, along));
    }

    @Test
    void aByHandVisitIsNotHiddenByAnotherHikesEnds() throws Exception {
        v.landmark("cape-town/by-the-gate", "hut", 120, 0);
        hike("FRIENDS");
        jdbc.update("update hike set hide_ends = true");
        befriend();
        UUID byHand = v.tick(a, "cape-town/by-the-gate", "FRIENDS", at(1));
        assertTrue(sees(other, byHand));
    }
}
