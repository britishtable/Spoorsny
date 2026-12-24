package za.kaapspoor.server.visit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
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

/** As the server ships: nobody but its owner sees a visit, however it is shared. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class VisitAccessSwitchedOffTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired NamedParameterJdbcTemplate named;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired Relations relations;
    @Autowired VisitAccess access;

    @BeforeEach
    @AfterEach
    void wipe() {
        clock.reset();
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    @Test
    void withTheSwitchOffOnlyTheOwner() throws Exception {
        PhotoFixtures f = new PhotoFixtures(mvc, json, jdbc, store);
        VisitFixtures v = new VisitFixtures(mvc, json, jdbc, store);
        String a = f.register("a@example.com");
        f.register("b@example.com");
        UUID owner = f.userId("a@example.com");
        UUID friend = f.userId("b@example.com");
        relations.befriend(owner, friend);
        v.landmark("cape-town/hut", "hut", 1000, 10);

        UUID track = UUID.randomUUID();
        v.putTrack(a, owner, track, clock.instant(), new double[] {0, 0}, new double[] {2000, 0});
        UUID hike = UUID.randomUUID();
        ObjectNode b = f.hikeBody("PUBLIC", clock.instant(), true);
        b.put("trackId", track.toString());
        f.putHike(a, hike, b).andExpect(status().isOk());
        UUID fromHike = v.visitOf(hike, "cape-town/hut");
        UUID byHand = v.tick(a, "cape-town/hut", "PUBLIC", clock.instant());

        for (UUID visit : new UUID[] {fromHike, byHand}) {
            assertTrue(access.canView(owner, visit));
            assertFalse(access.canView(friend, visit));
            assertFalse(access.canView(null, visit));
            assertEquals(List.of(), named.queryForList("select v.id from visit v join app_user u on u.id = v.user_id"
                    + " left join hike h on h.id = v.hike_id where v.id = :id and " + access.listSql(),
                    Map.of("id", visit, "me", friend), UUID.class));
            assertEquals(List.of(visit), named.queryForList("select v.id from visit v join app_user u on u.id = v.user_id"
                    + " left join hike h on h.id = v.hike_id where v.id = :id and " + access.listSql(),
                    Map.of("id", visit, "me", owner), UUID.class));
        }
    }
}
