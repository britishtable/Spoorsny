package za.kaapspoor.server.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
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
import org.springframework.transaction.support.TransactionTemplate;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/** The picture on an account: signed up, checked, put in place, replaced and taken away. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class AvatarApiTest {

    static final String ME = "me@example.com";
    static final String AVATAR = "/api/v1/me/avatar";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired ClaimedAccount claimed;
    @Autowired TransactionTemplate tx;

    PhotoFixtures f;
    String token;
    UUID me;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
        token = f.register(ME);
        me = f.userId(ME);
    }

    @AfterEach
    void wipe() {
        store.failing = false;
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private String key(UUID id) {
        return "avatars/" + me + "/" + id;
    }

    private ResultActions upload(String as, UUID id, long bytes) throws Exception {
        return mvc.perform(post(AVATAR + "/upload").header("Authorization", "Bearer " + as)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("id", id, "bytes", bytes))));
    }

    private ResultActions set(String as, UUID id) throws Exception {
        return mvc.perform(put(AVATAR).header("Authorization", "Bearer " + as)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("id", id))));
    }

    /** Plants a picture's file and puts it in place. */
    private UUID picture() throws Exception {
        UUID id = UUID.randomUUID();
        store.put(key(id), 40_000, clock.instant());
        set(token, id).andExpect(status().isOk());
        return id;
    }

    private String url() throws Exception {
        JsonNode body = json.readTree(mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        return body.get("avatarUrl").isNull() ? null : body.get("avatarUrl").asText();
    }

    @Test
    void uploadThenPutSetsThePicture() throws Exception {
        assertThat(url()).isNull();
        UUID id = UUID.randomUUID();
        upload(token, id, 40_000).andExpect(status().isOk())
                .andExpect(jsonPath("$.url").value(org.hamcrest.Matchers.endsWith("/" + key(id))))
                .andExpect(jsonPath("$.headers['Content-Type']").value("image/jpeg"));
        assertThat(store.signedBytes.get(key(id))).isEqualTo(40_000);

        store.put(key(id), 40_000, clock.instant());
        set(token, id).andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").value(org.hamcrest.Matchers.containsString(key(id))));
        assertThat(url()).contains(key(id));
    }

    @Test
    void aSizeOutsideTheLimitIsRefused() throws Exception {
        for (long bytes : new long[] {0, 300_001}) {
            upload(token, UUID.randomUUID(), bytes).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("A picture can be at most 300 KB."));
        }
        mvc.perform(post(AVATAR + "/upload").header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isBadRequest());
        mvc.perform(put(AVATAR).header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isBadRequest());
    }

    @Test
    void putWithoutTheFileIs409() throws Exception {
        set(token, UUID.randomUUID()).andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Upload the picture first."));
        assertThat(url()).isNull();
    }

    @Test
    void aFileOverTheSizeIsRefusedAndRemoved() throws Exception {
        UUID kept = picture();
        UUID id = UUID.randomUUID();
        store.put(key(id), 5_000_000, clock.instant());
        set(token, id).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A picture can be at most 300 KB."));
        assertThat(store.keys()).containsExactly(key(kept));
        assertThat(url()).contains(key(kept));
    }

    @Test
    void aFileThatIsNotAJpegIsRefusedAndRemoved() throws Exception {
        for (byte[] head : new byte[][] {{(byte) 0x89, 'P', 'N', 'G'}, "<!DOCTYPE".getBytes(), {}}) {
            UUID id = UUID.randomUUID();
            store.put(key(id), 40_000, clock.instant());
            store.putHead(key(id), head);
            set(token, id).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("That file isn't a photo."));
            assertThat(store.keys()).isEmpty();
        }
        assertThat(url()).isNull();
    }

    @Test
    void aNewPictureDeletesTheOldObject() throws Exception {
        picture();
        UUID second = picture();
        assertThat(store.keys()).containsExactly(key(second));
        assertThat(url()).contains(key(second));
    }

    @Test
    void theSamePictureAgainChangesNothing() throws Exception {
        UUID id = picture();
        set(token, id).andExpect(status().isOk());
        assertThat(store.keys()).containsExactly(key(id));
        // Its checked file can't be swapped for another through a new link.
        upload(token, id, 40_000).andExpect(status().isConflict());
    }

    @Test
    void deleteClearsItAndRemovesTheObject() throws Exception {
        picture();
        mvc.perform(delete(AVATAR).header("Authorization", "Bearer " + token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").value(org.hamcrest.Matchers.nullValue()));
        assertThat(store.keys()).isEmpty();
        assertThat(url()).isNull();
        // Again is no error.
        mvc.perform(delete(AVATAR).header("Authorization", "Bearer " + token)).andExpect(status().isOk());
    }

    @Test
    void anUnverifiedAccountCannotUpload() throws Exception {
        String other = f.registerUnverified("new@example.com");
        upload(other, UUID.randomUUID(), 40_000).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value(Verification.NOT_VERIFIED));
        UUID id = UUID.randomUUID();
        store.put("avatars/" + f.userId("new@example.com") + "/" + id, 40_000, clock.instant());
        set(other, id).andExpect(status().isForbidden());
    }

    @Test
    void someoneElsesPictureCannotBeTaken() throws Exception {
        UUID id = picture();
        String other = f.register("other@example.com");
        set(other, id).andExpect(status().isConflict());
        assertThat(store.keys()).containsExactly(key(id));
    }

    @Test
    void signedOutIs401() throws Exception {
        mvc.perform(delete(AVATAR)).andExpect(status().isUnauthorized());
    }

    @Test
    void theLinkIsTheSameWithinTheHourAndChangesAfterIt() throws Exception {
        // From the top of an hour, so that moving by minutes stays inside it. JWTs are checked by the real clock.
        Instant top = Instant.now().truncatedTo(ChronoUnit.HOURS);
        clock.set(top.plusSeconds(1));
        picture();
        String first = url();
        clock.set(top.plus(Duration.ofMinutes(59)));
        assertThat(url()).isEqualTo(first);
        clock.set(top.plus(Duration.ofMinutes(61)));
        assertThat(url()).isNotEqualTo(first);
    }

    @Test
    void anAccountTakenBackByItsOwnerLosesTheOldPicture() throws Exception {
        picture();
        tx.executeWithoutResult(s -> claimed.dropWhatOthersCanReach(me, "Hiker"));
        assertThat(store.keys()).isEmpty();
        assertThat(url()).isNull();
    }
}
