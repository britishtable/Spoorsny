package za.kaapspoor.server.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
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
import org.springframework.mock.web.MockHttpServletResponse;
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

/** What someone who is shown another person's picture gets when they open its link. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class PictureFileApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    ShareFixtures f;
    String token;
    UUID me;
    UUID sam;
    UUID picture;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        PhotoFixtures p = new PhotoFixtures(mvc, json, jdbc, store);
        f = new ShareFixtures(jdbc);
        token = p.register("me@example.com");
        me = p.userId("me@example.com");
        sam = f.user("Sam van Wyk");
        picture = give(sam, 5000);
    }

    @AfterEach
    void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private UUID give(UUID user, int bytes) {
        UUID id = UUID.randomUUID();
        jdbc.update("update app_user set avatar_id = ? where id = ?", id, user);
        store.put("avatars/" + user + "/" + id, bytes, Instant.now());
        return id;
    }

    private String link() throws Exception {
        String s = mvc.perform(get("/api/v1/people/" + sam + "/profile").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(s).get("person").get("avatarUrl").asText();
    }

    private MockHttpServletResponse open(String url) throws Exception {
        return mvc.perform(get(URI.create(url))).andReturn().getResponse();
    }

    @Test
    void aReaderGetsThePictureAndNothingThatSaysWhenItWasUploaded() throws Exception {
        MockHttpServletResponse got = open(link());
        assertThat(got.getStatus()).isEqualTo(200);
        assertThat(got.getContentType()).isEqualTo("image/jpeg");
        assertThat(got.getContentAsByteArray()).hasSize(5000).startsWith(0xFF, 0xD8, 0xFF);
        assertThat(got.getHeaderNames()).noneMatch(h -> h.equalsIgnoreCase("Last-Modified")
                || h.equalsIgnoreCase("ETag") || h.toLowerCase().startsWith("x-amz"));
    }

    @Test
    void theLinkNamesNeitherThePersonNorTheReader() throws Exception {
        assertThat(link()).startsWith("https://api.test/api/v1/pictures/" + picture + "?")
                .doesNotContain(sam.toString()).doesNotContain(me.toString());
    }

    @Test
    void theLinkIsTheSameForAWhileAndStopsWithinTheHour() throws Exception {
        long tenMinutes = 600;
        Instant start = Instant.ofEpochSecond((clock.instant().getEpochSecond() / tenMinutes + 1) * tenMinutes);
        clock.set(start.plusSeconds(1));
        String url = link();
        clock.set(start.plusSeconds(120));
        assertThat(link()).as("one link, fetched once, for a picture shown in many lists").isEqualTo(url);
        clock.set(start.plusSeconds(3599));
        assertThat(open(url).getStatus()).isEqualTo(200);
        clock.set(start.plusSeconds(3600));
        assertThat(open(url).getStatus()).isEqualTo(404);
    }

    @Test
    void aBlockEitherWayStopsTheReadersLinkAtOnceAndNobodyElses() throws Exception {
        String url = link();
        UUID other = f.user("Thandi Nkosi");
        f.block(sam, other);
        assertThat(open(url).getStatus()).isEqualTo(200);
        f.block(sam, me);
        assertThat(open(url).getStatus()).isEqualTo(404);
        jdbc.update("delete from user_block");
        f.block(me, sam);
        assertThat(open(url).getStatus()).isEqualTo(404);
    }

    @Test
    void aChangedOrRemovedPicturesLinkStopsAtOnce() throws Exception {
        String url = link();
        give(sam, 100);
        assertThat(open(url).getStatus()).isEqualTo(404);
    }

    @Test
    void aHiddenOrDeletedPersonsLinkStopsAtOnce() throws Exception {
        String url = link();
        jdbc.update("update app_user set hidden_at = now() where id = ?", sam);
        assertThat(open(url).getStatus()).isEqualTo(404);
        jdbc.update("update app_user set hidden_at = null, deleted_at = now() where id = ?", sam);
        assertThat(open(url).getStatus()).isEqualTo(404);
    }

    @Test
    void aChangedLinkOpensNothing() throws Exception {
        UUID other = give(f.user("Thandi Nkosi"), 10);
        String url = link();
        assertThat(open(url.replace(picture.toString(), other.toString())).getStatus()).isEqualTo(404);
        assertThat(open(url.replaceFirst("expires=\\d+", "expires=9999999999")).getStatus()).isEqualTo(404);
        assertThat(open(url.replaceFirst("reader=\\w+", "reader=")).getStatus()).isEqualTo(404);
        assertThat(open(url.replaceFirst("signature=.*", "signature=")).getStatus()).isEqualTo(404);
    }

    /** A picture's id is made up on a device and stands in its link: anyone could give their own the same one. */
    @Test
    void someoneWhoTakesThePicturesIdDoesNotGetTheirsShownInItsPlace() throws Exception {
        String url = link();
        UUID thief = f.user("Thandi Nkosi");
        jdbc.update("update app_user set avatar_id = ? where id = ?", picture, thief);
        store.put("avatars/" + thief + "/" + picture, 77, Instant.now());
        assertThat(open(url).getContentAsByteArray()).hasSize(5000);
        jdbc.update("update app_user set avatar_id = null where id = ?", sam);
        assertThat(open(url).getStatus()).isEqualTo(404);
    }
}
