package za.kaapspoor.server.photo;

import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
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

/** The photo settings: the limits, set small here, hold at the numbers set; sharing can be switched off again. */
@SpringBootTest(properties = {"kaapspoor.photos.per-hike-free=3", "kaapspoor.photos.account-bytes=1000",
        "kaapspoor.photos.shared=false"})
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class PhotoSettingsApiTest {

    static final String A = "a@example.com";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired za.kaapspoor.server.friends.Relations relations;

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
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private Instant now() {
        return clock.instant();
    }

    @Test
    void thePerHikeLimitIsASetting() throws Exception {
        String t = f.register(A);
        UUID hike = f.hike(t, "FRIENDS", now());
        for (int i = 0; i < 3; i++) {
            f.photo(t, A, hike, now(), 10, 10);
        }
        UUID fourth = UUID.randomUUID();
        f.plant(f.userId(A), fourth, 10, 10, now());
        f.putPhoto(t, fourth, f.photoBody(hike, now()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("You've added 3 photos, the most for a hike."));
        f.upload(t, UUID.randomUUID(), hike, 10, 10)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("You've added 3 photos, the most for a hike."));
    }

    @Test
    void anAccountsPhotosHaveATotalStorageCap() throws Exception {
        String t = f.register(A);
        UUID first = f.hike(t, "FRIENDS", now());
        UUID second = f.hike(t, "FRIENDS", now());
        f.photo(t, A, first, now(), 500, 100);
        f.photo(t, A, second, now(), 200, 100);
        // 900 kept: a link for 101 more is refused, for 100 more it's given.
        f.upload(t, UUID.randomUUID(), second, 51, 50)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Your photos fill the space an account can keep. Delete some to add more."));
        f.upload(t, UUID.randomUUID(), second, 50, 50).andExpect(status().isOk());
        // And the record is checked too, against what is really in storage.
        UUID over = UUID.randomUUID();
        f.plant(f.userId(A), over, 60, 50, now());
        f.putPhoto(t, over, f.photoBody(second, now()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Your photos fill the space an account can keep. Delete some to add more."));
        UUID fits = UUID.randomUUID();
        f.plant(f.userId(A), fits, 50, 50, now());
        f.putPhoto(t, fits, f.photoBody(second, now())).andExpect(status().isOk());
    }

    @Test
    void withSharingSwitchedOffOnlyTheOwner() throws Exception {
        String a = f.register(A);
        String b = f.register("b@example.com");
        relations.befriend(f.userId(A), f.userId("b@example.com"));
        for (String visibility : new String[] {"FRIENDS", "PUBLIC"}) {
            UUID hike = f.hike(a, visibility, now());
            UUID id = f.photo(a, A, hike, now(), 10, 10);
            for (String size : new String[] {"thumb", "full"}) {
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                                .get("/api/v1/photos/" + id + "/file?size=" + size).header("Authorization", "Bearer " + b))
                        .andExpect(status().isNotFound());
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                                .get("/api/v1/photos/" + id + "/file?size=" + size).header("Authorization", "Bearer " + a))
                        .andExpect(status().isOk());
            }
            // The hike itself still opens for a friend, with no photos in it; its owner still gets them.
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                            .get("/api/v1/hikes/" + hike + "/shared").header("Authorization", "Bearer " + b))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.photos.length()").value(0));
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                            .get("/api/v1/hikes/" + hike + "/shared").header("Authorization", "Bearer " + a))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.photos.length()").value(1));
        }
    }
}
