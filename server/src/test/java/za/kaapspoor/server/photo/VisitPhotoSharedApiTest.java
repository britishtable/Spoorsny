package za.kaapspoor.server.photo;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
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
import za.kaapspoor.server.visit.VisitFixtures;

/** What plan 5c will turn on: with both switches on, a visit's photo follows the visit's own rule. */
@SpringBootTest(properties = {"kaapspoor.photos.shared=true", "kaapspoor.visits.shared=true"})
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class VisitPhotoSharedApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired Relations relations;

    @BeforeEach
    @AfterEach
    void wipe() {
        clock.reset();
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private ResultActions file(String token, UUID photo) throws Exception {
        return mvc.perform(get("/api/v1/photos/" + photo + "/file").header("Authorization", "Bearer " + token));
    }

    @Test
    void withBothSwitchesOnAFriendGetsAFriendsVisitPhoto() throws Exception {
        PhotoFixtures f = new PhotoFixtures(mvc, json, jdbc, store);
        VisitFixtures v = new VisitFixtures(mvc, json, jdbc, store);
        String a = f.register("a@example.com");
        String friend = f.register("b@example.com");
        String stranger = f.register("c@example.com");
        UUID me = f.userId("a@example.com");
        relations.befriend(me, f.userId("b@example.com"));
        v.landmark("cape-town/hut", "hut", 0, 0);
        v.landmark("cape-town/cave", "cave", 500, 0);
        UUID shared = v.tick(a, "cape-town/hut", "FRIENDS", clock.instant());
        UUID mine = v.tick(a, "cape-town/cave", "PRIVATE", clock.instant());
        UUID onShared = v.visitPhoto(a, me, shared, clock.instant(), 10, 10);
        UUID onMine = v.visitPhoto(a, me, mine, clock.instant(), 10, 10);

        file(friend, onShared).andExpect(status().isOk());
        file(stranger, onShared).andExpect(status().isNotFound());
        file(friend, onMine).andExpect(status().isNotFound());
        file(a, onMine).andExpect(status().isOk());

        // One an admin has hidden is its owner's only, as on a hike.
        jdbc.update("update photo set hidden_at = now() where id = ?", onShared);
        file(friend, onShared).andExpect(status().isNotFound());
        file(a, onShared).andExpect(status().isOk());
    }
}
