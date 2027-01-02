package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.premium.PremiumFixtures.grant;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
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
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;
import za.kaapspoor.server.visit.VisitFixtures;

/** How many photos, and how many bytes of them, by whether the account has premium at that moment. The numbers are set small. */
@SpringBootTest(properties = {"kaapspoor.premium.mode=ON", "kaapspoor.photos.per-hike-free=2",
        "kaapspoor.photos.per-hike-premium=4", "kaapspoor.photos.account-bytes=1000",
        "kaapspoor.photos.account-bytes-premium=5000"})
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class PhotosByPlanApiTest {

    private static final String A = "a@example.com";
    private static final String HIKE_FULL = "You've added 2 photos, the most for a hike.";
    private static final String ACCOUNT_FULL = "Your photos fill the space an account can keep. Delete some to add more.";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    private PhotoFixtures f;
    private String token;
    private UUID user;
    private UUID hike;

    @BeforeEach
    void clean() throws Exception {
        clock.reset();
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
        token = f.register(A);
        user = f.userId(A);
        hike = f.hike(token, "FRIENDS", clock.instant());
    }

    @AfterEach
    void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private void photos(UUID on, int count, int bytesEach) throws Exception {
        for (int i = 0; i < count; i++) {
            f.photo(token, A, on, clock.instant(), bytesEach - 10, 10);
        }
    }

    private ResultActions ask(UUID on, int bytes) throws Exception {
        return f.upload(token, UUID.randomUUID(), on, bytes - 10, 10);
    }

    private void subscribed() {
        sub(jdbc, user, Source.PLAY, SubState.ACTIVE, clock.instant().plus(Duration.ofDays(30)));
    }

    private void lapsed() {
        jdbc.update("update subscription set state = 'EXPIRED' where user_id = ?", user);
    }

    private JsonNode me(String path) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/me" + path).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    @Test
    void atTheFreeLimitTheRefusalSaysWhatPremiumAllows() throws Exception {
        photos(hike, 2, 20);
        ask(hike, 20).andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value(HIKE_FULL))
                .andExpect(jsonPath("$.limit").value("HIKE"))
                .andExpect(jsonPath("$.premiumAllows").value(4));
        // The record is held to the same rule, and told the same.
        UUID third = UUID.randomUUID();
        f.plant(user, third, 10, 10, clock.instant());
        f.putPhoto(token, third, f.photoBody(hike, clock.instant())).andExpect(status().isConflict())
                .andExpect(jsonPath("$.limit").value("HIKE"))
                .andExpect(jsonPath("$.premiumAllows").value(4));
    }

    @Test
    void premiumCountsFromTheMomentTheUploadIsAskedFor() throws Exception {
        photos(hike, 2, 20);
        ask(hike, 20).andExpect(status().isConflict());
        subscribed();
        ask(hike, 20).andExpect(status().isOk());
        photos(hike, 2, 20);
        // At the top there is nothing more to offer.
        ask(hike, 20).andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("You've added 4 photos, the most for a hike."))
                .andExpect(jsonPath("$.limit").doesNotExist())
                .andExpect(jsonPath("$.premiumAllows").doesNotExist());
    }

    @Test
    void aPlaceHasTheSameTwoNumbers() throws Exception {
        VisitFixtures v = new VisitFixtures(mvc, json, jdbc, store);
        v.landmark("test/hut", "hut", 300, 400);
        UUID visit = v.tick(token, "test/hut", "FRIENDS", clock.instant());
        for (int i = 0; i < 2; i++) {
            UUID id = UUID.randomUUID();
            v.plant(user, id, 10, 10);
            v.putPhoto(token, id, v.visitPhotoBody(visit, clock.instant())).andExpect(status().isOk());
        }
        v.uploadForVisit(token, UUID.randomUUID(), visit, 10, 10).andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("A place can have at most 2 photos."))
                .andExpect(jsonPath("$.limit").value("PLACE"))
                .andExpect(jsonPath("$.premiumAllows").value(4));
        subscribed();
        v.uploadForVisit(token, UUID.randomUUID(), visit, 10, 10).andExpect(status().isOk());
    }

    @Test
    void aGrantAllowsAsMuchAsASubscription() throws Exception {
        grant(jdbc, user, "TESTER", clock.instant().plus(Duration.ofDays(9)));
        photos(hike, 2, 20);
        ask(hike, 20).andExpect(status().isOk());
    }

    @Test
    void whenPremiumEndsNothingIsRemovedAndNothingMoreGoesOn() throws Exception {
        subscribed();
        photos(hike, 3, 20);
        lapsed();

        JsonNode kept = f.feed(token, "");
        assertThat(kept.get("photos")).hasSize(3).allMatch(p -> !p.get("deleted").asBoolean());
        assertThat(store.keys()).hasSize(6);
        UUID one = UUID.fromString(kept.get("photos").get(0).get("id").asText());
        mvc.perform(get("/api/v1/photos/" + one + "/file?size=full").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk());

        ask(hike, 20).andExpect(status().isConflict()).andExpect(jsonPath("$.premiumAllows").value(4));
        // One it has can still be described, and another hike has its own two.
        Instant later = clock.instant().plusSeconds(1);
        clock.advance(1);
        ObjectNode words = f.photoBody(hike, later);
        words.put("description", "Afterwards");
        assertThat(f.putPhotoOk(token, one, words).get("description").asText()).isEqualTo("Afterwards");
        ask(f.hike(token, "FRIENDS", clock.instant()), 20).andExpect(status().isOk());
    }

    @Test
    void overWhatPremiumAllowsItIsNotOffered() throws Exception {
        subscribed();
        photos(hike, 4, 20);
        lapsed();
        ask(hike, 20).andExpect(status().isConflict()).andExpect(jsonPath("$.premiumAllows").doesNotExist());
    }

    @Test
    void theAccountsSpaceHasTwoSizes() throws Exception {
        UUID second = f.hike(token, "FRIENDS", clock.instant());
        photos(hike, 1, 900);
        ask(second, 200).andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value(ACCOUNT_FULL))
                .andExpect(jsonPath("$.limit").value("ACCOUNT"))
                .andExpect(jsonPath("$.premiumAllows").value(5000));

        subscribed();
        ask(second, 200).andExpect(status().isOk());
        photos(second, 2, 2000);
        ask(f.hike(token, "FRIENDS", clock.instant()), 200).andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value(ACCOUNT_FULL))
                .andExpect(jsonPath("$.premiumAllows").doesNotExist());

        lapsed();
        assertThat(f.feed(token, "").get("photos")).hasSize(3).allMatch(p -> !p.get("deleted").asBoolean());
        // A photo it has whose file storage lost can be put back: that adds nothing.
        UUID lost = UUID.fromString(f.feed(token, "").get("photos").get(0).get("id").asText());
        store.delete(PhotoFixtures.key(user, lost, "full"));
        f.upload(token, lost, hike, 890, 10).andExpect(status().isOk());
    }

    @Test
    void theAccountIsToldTheNumbersItIsHeldTo() throws Exception {
        assertThat(me("").get("photosPerHike").asInt()).isEqualTo(2);
        JsonNode free = me("/premium");
        assertThat(free.get("limits").get("photosPerHike").asInt()).isEqualTo(2);
        assertThat(free.get("limits").get("photoBytes").asLong()).isEqualTo(1000);
        assertThat(free.get("premiumLimits").get("photosPerHike").asInt()).isEqualTo(4);
        assertThat(free.get("premiumLimits").get("photoBytes").asLong()).isEqualTo(5000);

        subscribed();
        assertThat(me("").get("photosPerHike").asInt()).isEqualTo(4);
        assertThat(me("/premium").get("limits").get("photosPerHike").asInt()).isEqualTo(4);
        assertThat(me("/premium").has("premiumLimits")).isFalse();
    }
}
