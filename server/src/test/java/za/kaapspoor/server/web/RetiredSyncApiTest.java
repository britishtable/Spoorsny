package za.kaapspoor.server.web;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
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
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/** An app from before hikes had their own lines is told to update, and syncs nothing. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class RetiredSyncApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    @BeforeEach
    @AfterEach
    void wipe() {
        clock.reset();
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private static MockHttpServletRequestBuilder[] retired(UUID id) {
        return new MockHttpServletRequestBuilder[] {
            get("/api/v1/hikes"),
            get("/api/v1/hikes?since=3&limit=500"),
            // What it holds is not read: an old app's hike has a trackId, and so may anything be in it.
            put("/api/v1/hikes/" + id).contentType(MediaType.APPLICATION_JSON).content("{\"trackId\":\"" + id + "\"}"),
            get("/api/v1/tracks"),
            get("/api/v1/tracks?since=3"),
            put("/api/v1/tracks/" + id).contentType(MediaType.APPLICATION_JSON).content("{}"),
            post("/api/v1/tracks/" + id + "/upload"),
            get("/api/v1/tracks/" + id + "/file"),
        };
    }

    @Test
    void theOldSyncAddressesSayToUpdate() throws Exception {
        PhotoFixtures f = new PhotoFixtures(mvc, json, jdbc, store);
        String token = f.register("a@example.com");
        UUID id = f.hike(token, "PRIVATE", clock.instant());
        for (MockHttpServletRequestBuilder request : retired(id)) {
            mvc.perform(request.header("Authorization", "Bearer " + token))
                    .andExpect(status().isGone())
                    .andExpect(jsonPath("$.detail").value("This version of the app can no longer sync. Update it and nothing is lost."));
        }
    }

    @Test
    void theyStillAskForASignIn() throws Exception {
        for (MockHttpServletRequestBuilder request : retired(UUID.randomUUID())) {
            mvc.perform(request).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void whatOthersSeeOfAHikeIsWhereItWas() throws Exception {
        PhotoFixtures f = new PhotoFixtures(mvc, json, jdbc, store);
        String token = f.register("a@example.com");
        UUID id = f.hike(token, "PRIVATE", clock.instant());
        mvc.perform(get("/api/v1/hikes/" + id + "/shared").header("Authorization", "Bearer " + token)).andExpect(status().isOk());
    }
}
