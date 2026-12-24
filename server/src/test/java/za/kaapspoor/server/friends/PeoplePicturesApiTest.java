package za.kaapspoor.server.friends;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.hike.ShareFixtures;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/** Who is given the link to a person's picture: whoever may be given their name, and nobody else. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class PeoplePicturesApiTest {

    static final String ME = "me@example.com";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    PhotoFixtures p;
    ShareFixtures f;
    String token;
    UUID me;
    UUID sam;
    String samKey;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        p = new PhotoFixtures(mvc, json, jdbc, store);
        f = new ShareFixtures(jdbc);
        token = p.register(ME);
        me = p.userId(ME);
        sam = f.user("Sam van Wyk");
        samKey = picture(sam);
        jdbc.update("update app_user set searchable = true where id = ?", sam);
    }

    @AfterEach
    void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private String picture(UUID user) {
        UUID id = UUID.randomUUID();
        jdbc.update("update app_user set avatar_id = ? where id = ?", id, user);
        return "https://api.test/api/v1/pictures/" + id + "?";
    }

    private String body(String path) throws Exception {
        return mvc.perform(get(path).header("Authorization", "Bearer " + token)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
    }

    private JsonNode read(String path) throws Exception {
        return json.readTree(body(path));
    }

    private void request(UUID from, UUID to) {
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, now())",
                UUID.randomUUID(), from, to);
    }

    @Test
    void searchResultsCarryThePictureLink() throws Exception {
        assertThat(read("/api/v1/people/search?q=sam").get(0).get("avatarUrl").asText()).startsWith(samKey).doesNotContain(sam.toString());
    }

    @Test
    void aPersonWithoutAPictureHasNull() throws Exception {
        jdbc.update("update app_user set avatar_id = null where id = ?", sam);
        JsonNode found = read("/api/v1/people/search?q=sam").get(0);
        assertThat(found.has("avatarUrl")).isTrue();
        assertThat(found.get("avatarUrl").isNull()).isTrue();
    }

    @Test
    void theOverviewCarriesItForFriendsAndPeopleWhoAsked() throws Exception {
        f.befriend(me, sam);
        UUID thandi = f.user("Thandi Nkosi");
        String thandiKey = picture(thandi);
        request(thandi, me);
        JsonNode o = read("/api/v1/friends");
        assertThat(o.get("friends").get(0).get("avatarUrl").asText()).startsWith(samKey).doesNotContain(sam.toString());
        assertThat(o.get("incoming").get(0).get("person").get("avatarUrl").asText()).startsWith(thandiKey);
    }

    /** Someone I asked who then blocks me must look the same to me: so nobody I asked shows a picture there. */
    @Test
    void aRequestISentLooksTheSameWhetherOrNotTheyBlockedMe() throws Exception {
        String sent = mvc.perform(post("/api/v1/friends/requests").header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("userId", sam))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(sent).doesNotContain("avatars/").doesNotContain("/pictures/");
        String before = body("/api/v1/friends");
        f.block(sam, me);
        assertThat(body("/api/v1/friends")).isEqualTo(before).doesNotContain("avatars/").doesNotContain("/pictures/");
    }

    @Test
    void aHiddenPersonsPictureIsNeverSent() throws Exception {
        f.befriend(me, sam);
        UUID hike = f.hike(sam, "FRIENDS", null);
        jdbc.update("update app_user set hidden_at = now() where id = ?", sam);
        for (String path : new String[] {"/api/v1/people/search?q=sam", "/api/v1/friends", "/api/v1/friends/hikes"}) {
            assertThat(body(path)).doesNotContain("avatars/").doesNotContain("/pictures/");
        }
        mvc.perform(get("/api/v1/hikes/" + hike + "/shared").header("Authorization", "Bearer " + token))
                .andExpect(status().isNotFound());
    }

    @Test
    void friendsHikesCarryIt() throws Exception {
        f.befriend(me, sam);
        UUID hike = f.hike(sam, "FRIENDS", null);
        assertThat(read("/api/v1/friends/hikes").get("hikes").get(0).get("person").get("avatarUrl").asText())
                .startsWith(samKey).doesNotContain(sam.toString());
        assertThat(read("/api/v1/hikes/" + hike + "/shared").get("person").get("avatarUrl").asText()).startsWith(samKey).doesNotContain(sam.toString());
        String mine = picture(me);
        UUID own = f.hike(me, "PRIVATE", null);
        assertThat(read("/api/v1/hikes/" + own + "/shared").get("person").get("avatarUrl").asText()).contains("avatars/" + me + "/" + mine.replaceAll(".*/|[?]", ""));
    }

    @Test
    void blockedPeopleAreListedWithoutOne() throws Exception {
        f.block(me, sam);
        assertThat(body("/api/v1/blocks")).contains("Sam van Wyk").doesNotContain("avatar");
    }
}
