package za.kaapspoor.server.photo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.photo.PhotoFixtures.key;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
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
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

/** What someone who is shown another person's photo gets when they open its link. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class SharedPhotoFileApiTest {

    static final String A = "a@example.com";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    PhotoFixtures f;
    String a;
    String b;
    UUID hike;
    UUID photo;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
        a = f.register(A);
        b = f.register("b@example.com");
        hike = f.hike(a, "PUBLIC", clock.instant());
        photo = f.photo(a, A, hike, clock.instant(), 5000, 700);
    }

    @AfterEach
    void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private String link(String token, String size) throws Exception {
        String s = mvc.perform(get("/api/v1/photos/" + photo + "/file?size=" + size)
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(s).get("url").asText();
    }

    private MockHttpServletResponse open(String url) throws Exception {
        return mvc.perform(get(URI.create(url))).andReturn().getResponse();
    }

    @Test
    void aViewerGetsTheFileAndNoHeaderThatSaysWhenItWasUploaded() throws Exception {
        MockHttpServletResponse full = open(link(b, "full"));
        assertThat(full.getStatus()).isEqualTo(200);
        assertThat(full.getContentType()).isEqualTo("image/jpeg");
        assertThat(full.getContentAsByteArray()).hasSize(5000).startsWith(0xFF, 0xD8, 0xFF);
        assertThat(full.getHeader("Content-Length")).isEqualTo("5000");
        assertThat(full.getHeaderNames()).noneMatch(h -> h.equalsIgnoreCase("Last-Modified")
                || h.equalsIgnoreCase("ETag") || h.toLowerCase().startsWith("x-amz"));
        assertThat(open(link(b, "thumb")).getContentAsByteArray()).hasSize(700);
    }

    @Test
    void aViewersLinkNeitherLeadsToStorageNorNamesTheOwner() throws Exception {
        assertThat(link(b, "full")).startsWith("https://api.test/api/v1/photos/" + photo + "/shared/full?")
                .doesNotContain(f.userId(A).toString());
        assertThat(link(a, "full")).isEqualTo("https://media.test/get/" + key(f.userId(A), photo, "full"));
    }

    @Test
    void theLinkInASharedHikeOpens() throws Exception {
        String s = mvc.perform(get("/api/v1/hikes/" + hike + "/shared").header("Authorization", "Bearer " + b))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(open(json.readTree(s).get("photos").get(0).get("thumbUrl").asText()).getContentAsByteArray())
                .hasSize(700);
    }

    @Test
    void aLinkWorksForAnHour() throws Exception {
        String url = link(b, "thumb");
        clock.advance(3590);
        assertThat(open(url).getStatus()).isEqualTo(200);
        clock.advance(20);
        assertThat(open(url).getStatus()).isEqualTo(404);
    }

    @Test
    void aChangedLinkOpensNothing() throws Exception {
        UUID other = f.photo(a, A, f.hike(a, "PRIVATE", clock.instant()), clock.instant(), 10, 10);
        String url = link(b, "thumb");
        assertThat(open(url.replace(photo.toString(), other.toString())).getStatus()).isEqualTo(404);
        assertThat(open(url.replace("/shared/thumb", "/shared/full")).getStatus()).isEqualTo(404);
        assertThat(open(url.replaceFirst("expires=\\d+", "expires=9999999999")).getStatus()).isEqualTo(404);
        assertThat(open(url.replaceFirst("signature=.*", "signature=")).getStatus()).isEqualTo(404);
        assertThat(open("https://api.test/api/v1/photos/" + photo + "/shared/thumb").getStatus()).isEqualTo(400);
    }

    @Test
    void aDeletedPhotosLinkStopsAtOnce() throws Exception {
        String url = link(b, "thumb");
        clock.advance(1);
        ObjectNode del = f.photoBody(hike, clock.instant());
        del.put("deleted", true);
        f.putPhotoOk(a, photo, del);
        assertThat(open(url).getStatus()).isEqualTo(404);
    }
}
