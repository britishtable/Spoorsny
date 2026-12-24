package za.kaapspoor.server.profile;

import static org.assertj.core.api.Assertions.assertThat;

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
import za.kaapspoor.server.hike.ShareFixtures;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;
import za.kaapspoor.server.visit.VisitFixtures;

/** The places on a profile: counted for the person themselves, and for nobody else while places are not shared. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class ProfilePlacesApiTest {

    static final String HUT = "cape-town/the-hut";
    static final String PEAK = "cape-town/the-peak";
    static final String GONE = "cape-town/gone";
    static final String FAR = "cape-town/far";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    PhotoFixtures p;
    VisitFixtures v;
    ProfileFixtures pf;
    String a;
    String friend;
    UUID owner;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        p = new PhotoFixtures(mvc, json, jdbc, store);
        v = new VisitFixtures(mvc, json, jdbc, store);
        pf = new ProfileFixtures(mvc, json, jdbc);
        a = p.register("a@example.com");
        friend = p.register("b@example.com");
        owner = p.userId("a@example.com");
        new ShareFixtures(jdbc).befriend(owner, p.userId("b@example.com"));
        v.landmark(HUT, "hut", 1000, 10);
        v.landmark(PEAK, "peak", 2000, 10);
        v.landmark(GONE, "hut", 9000, 10);
        v.landmark(FAR, "hut", 20_000, 10);
        v.retire(GONE);
    }

    @AfterEach
    void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    /** A finished Everyone hike, its ends shown, past the hut and the peak. */
    private UUID hike(Instant at) throws Exception {
        UUID track = UUID.randomUUID();
        v.putTrack(a, owner, track, at, new double[] {0, 0}, new double[] {4000, 0});
        UUID id = UUID.randomUUID();
        ObjectNode b = p.hikeBody("PUBLIC", at, true);
        b.put("trackId", track.toString());
        b.put("hideEnds", false);
        p.putHike(a, id, b).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());
        assertThat(v.tickedBy(id)).containsExactly(HUT, PEAK);
        return id;
    }

    private JsonNode stats(String token) throws Exception {
        return pf.read(token, owner, "profile").get("stats");
    }

    private void byHand(String landmark, String when, String visibility) throws Exception {
        ObjectNode b = v.visitBody(landmark, when, clock.instant());
        b.put("visibility", visibility);
        v.putVisitOk(a, UUID.randomUUID(), b);
    }

    @Test
    void placesAreCountedOnceHoweverOftenAndByArea() throws Exception {
        hike(clock.instant().minusSeconds(200));
        hike(clock.instant().minusSeconds(100));
        byHand(HUT, null, "PUBLIC");
        JsonNode body = pf.read(a, owner, "profile");
        assertThat(body.get("stats").get("placesTotal").asInt()).isEqualTo(2);
        // The retired landmark is not among those there are to see.
        assertThat(body.get("places").toString()).isEqualTo("[{\"region\":\"cape-town\",\"been\":2,\"of\":3}]");
        JsonNode places = pf.read(a, owner, "places?region=cape-town");
        assertThat(places).hasSize(2);
        assertThat(places.get(0).get("place").get("landmarkId").asText()).isEqualTo(HUT);
        assertThat(places.get(0).get("times").asInt()).isEqualTo(3);
        assertThat(places.get(1).get("times").asInt()).isEqualTo(2);
        assertThat(pf.read(a, owner, "places?region=winelands")).isEmpty();
    }

    @Test
    void thisYearIsTheSouthAfricanYearAndAnUndatedTickIsNotInIt() throws Exception {
        clock.set(Instant.parse("2026-12-31T22:30:00Z")); // half past midnight on 1 January 2027 in South Africa
        UUID hike = hike(clock.instant().minusSeconds(100));
        assertThat(pf.read(a, owner, "profile").get("stats").get("placesThisYear").asInt()).isEqualTo(2);
        pf.hikedOn(hike, java.time.LocalDate.parse("2026-12-31"));
        assertThat(stats(a).get("placesThisYear").asInt()).isZero();
        byHand(FAR, null, "PUBLIC");
        assertThat(stats(a).get("placesThisYear").asInt()).isZero();
        assertThat(stats(a).get("placesTotal").asInt()).isEqualTo(3);
        byHand(HUT, "2027", "PUBLIC");
        assertThat(stats(a).get("placesThisYear").asInt()).isEqualTo(1);
    }

    /** Ticks are their owner's alone for now: a profile neither shows nor counts them, even on Everyone. */
    @Test
    void nobodyElseIsShownOrToldOfThePlaces() throws Exception {
        String empty = pf.read(friend, owner, "profile").toString();
        byHand(FAR, "2026", "PUBLIC");
        assertThat(pf.read(friend, owner, "profile").toString()).isEqualTo(empty);
        hike(clock.instant().minusSeconds(100));
        JsonNode body = pf.read(friend, owner, "profile");
        assertThat(body.get("stats").get("hikes").asInt()).isEqualTo(1);
        assertThat(body.get("stats").get("placesTotal").asInt()).isZero();
        assertThat(body.get("stats").get("placesThisYear").asInt()).isZero();
        assertThat(body.get("places")).isEmpty();
        assertThat(pf.read(friend, owner, "places?region=cape-town")).isEmpty();
    }
}
