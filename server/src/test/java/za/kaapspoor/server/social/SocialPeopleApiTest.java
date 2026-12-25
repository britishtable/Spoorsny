package za.kaapspoor.server.social;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.PUT;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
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
import za.kaapspoor.server.social.SocialFixtures.Hiker;

/** People and their pictures beside what was said on a hike, and what a profile gives away of it. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class SocialPeopleApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    SocialFixtures f;
    Hiker owner;
    Hiker ben;
    Hiker dan;
    Hiker stranger;
    UUID hike;

    /** Ben and Dan are Anna's friends and not each other's. All have a picture. The hike is shared with Everyone. */
    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        TestData.wipe(jdbc);
        f = new SocialFixtures(mvc, json, jdbc);
        owner = f.hiker("Anna Owner");
        ben = f.hiker("Ben Friend");
        dan = f.hiker("Dan Friend");
        stranger = f.hiker("Stan Stranger");
        f.share.befriend(owner.id(), ben.id());
        f.share.befriend(owner.id(), dan.id());
        for (Hiker h : new Hiker[] {owner, ben, dan, stranger}) {
            UUID picture = UUID.randomUUID();
            jdbc.update("update app_user set avatar_id = ? where id = ?", picture, h.id());
            String key = "avatars/" + h.id() + "/" + picture;
            store.put(key, 4, clock.instant());
            store.putHead(key, new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF});
        }
        hike = f.share.hike(owner.id(), "PUBLIC", null);
        f.comment(ben, hike, "Lovely day");
        f.react(ben, hike);
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private int open(JsonNode person) throws Exception {
        return mvc.perform(get(URI.create(person.get("avatarUrl").asText()))).andReturn().getResponse().getStatus();
    }

    @Test
    void whoeverSaidItComesWithTheirPictureOnALinkMadeForTheReader() throws Exception {
        JsonNode toDan = f.read(dan, "/hikes/" + hike + "/comments").get(0).get("person");
        JsonNode toAnna = f.read(owner, "/hikes/" + hike + "/comments").get(0).get("person");
        JsonNode wellDone = f.read(dan, "/hikes/" + hike + "/reactions").get("people").get(0);
        JsonNode news = f.read(owner, "/activity").get(0).get("people").get(0);
        // Your own comes straight from storage, as it does everywhere else.
        JsonNode mine = f.read(ben, "/hikes/" + hike + "/comments").get(0).get("person");
        assertThat(mine.get("avatarUrl").asText()).startsWith("https://media.test/get/avatars/" + ben.id());
        for (JsonNode p : new JsonNode[] {toDan, toAnna, wellDone, news}) {
            assertThat(p.get("displayName").asText()).isEqualTo("Ben Friend");
            assertThat(open(p)).isEqualTo(200);
            assertThat(p.get("avatarUrl").asText()).doesNotContain(ben.id().toString());
        }
        assertThat(toDan.get("avatarUrl")).isEqualTo(wellDone.get("avatarUrl")).isNotEqualTo(toAnna.get("avatarUrl"));
        assertThat(news.get("avatarUrl")).isEqualTo(toAnna.get("avatarUrl"));
    }

    /** Dan and Ben both know Anna; neither chose to be found by the other. */
    @Test
    void someoneMetInTheCommentsSaysNothingOfWhoTheyKnow() throws Exception {
        assertThat(f.read(dan, "/hikes/" + hike + "/comments").get(0).get("person").get("mutualFriends").asInt()).isZero();
        assertThat(f.read(dan, "/hikes/" + hike + "/reactions").get("people").get(0).get("mutualFriends").asInt()).isZero();
    }

    @Test
    void aBlockStopsThePictureFromTheCommentsAtOnce() throws Exception {
        JsonNode toDan = f.read(dan, "/hikes/" + hike + "/comments").get(0).get("person");
        JsonNode toAnna = f.read(owner, "/hikes/" + hike + "/comments").get(0).get("person");
        assertThat(f.status(ben, PUT, "/blocks/" + dan.id(), null)).isEqualTo(204);
        assertThat(open(toDan)).isEqualTo(404);
        assertThat(open(toAnna)).isEqualTo(200);
        assertThat(f.bodies(dan, hike)).isEmpty();
        assertThat(f.read(dan, "/hikes/" + hike + "/reactions").get("count").asInt()).isZero();
    }

    @Test
    void aProfileCountsWhatWasSaidForItsOwnerAndTheirFriendsOnly() throws Exception {
        for (Hiker h : new Hiker[] {owner, dan}) {
            JsonNode row = f.read(h, "/people/" + owner.id() + "/hikes").get("hikes").get(0);
            assertThat(row.get("commentCount").asInt()).isEqualTo(1);
            assertThat(row.get("reactionCount").asInt()).isEqualTo(1);
        }
        JsonNode row = f.read(stranger, "/people/" + owner.id() + "/hikes").get("hikes").get(0);
        assertThat(row.get("id").asText()).isEqualTo(hike.toString());
        // The same answer as for a hike nothing was said on.
        UUID quiet = f.share.hike(owner.id(), "PUBLIC", null);
        for (JsonNode h : f.read(stranger, "/people/" + owner.id() + "/hikes").get("hikes")) {
            assertThat(h.get("commentCount").asInt()).isZero();
            assertThat(h.get("reactionCount").asInt()).isZero();
            assertThat(h.get("reacted").asBoolean()).isFalse();
        }
        assertThat(quiet).isNotNull();
        for (String what : new String[] {"/profile", "/hikes"}) {
            String raw = f.call(stranger, GET, "/people/" + owner.id() + what).andReturn().getResponse().getContentAsString();
            assertThat(raw).doesNotContain("Ben", "Lovely");
        }
    }

    /** Someone who said well done while a friend, and is one no longer, is told no more than a stranger. */
    @Test
    void aFormerFriendIsToldNothingOfWhatWasSaidNorThatTheySaidIt() throws Exception {
        jdbc.update("delete from friendship where ? in (user_a, user_b)", ben.id());
        JsonNode row = f.read(ben, "/people/" + owner.id() + "/hikes").get("hikes").get(0);
        assertThat(row.get("commentCount").asInt()).isZero();
        assertThat(row.get("reacted").asBoolean()).isFalse();
    }
}
