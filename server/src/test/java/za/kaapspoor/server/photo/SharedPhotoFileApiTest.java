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
    @Autowired PhotoLinks links;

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
    void aFriendIsRefusedAPhotoOfAHikeLoggedByHandUntilItsOwnerHasChosen() throws Exception {
        jdbc.update("insert into friendship (user_a, user_b, created_at) select least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now()",
                f.userId(A), f.userId("b@example.com"), f.userId(A), f.userId("b@example.com"));
        UUID byHand = UUID.randomUUID();
        ObjectNode body = f.hikeBody("FRIENDS", clock.instant(), false);
        f.putHike(a, byHand, body).andExpect(status().isOk());
        UUID p = f.photo(a, A, byHand, clock.instant(), 10, 10);
        for (String size : new String[] {"full", "thumb"}) {
            mvc.perform(get("/api/v1/photos/" + p + "/file?size=" + size).header("Authorization", "Bearer " + b))
                    .andExpect(status().isNotFound());
        }

        clock.advance(1);
        body.put("updatedAt", clock.instant().toString()).put("shareConfirmed", true);
        f.putHike(a, byHand, body).andExpect(status().isOk());
        mvc.perform(get("/api/v1/photos/" + p + "/file?size=thumb").header("Authorization", "Bearer " + b))
                .andExpect(status().isOk());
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
        assertThat(open(url.replaceFirst("reader=.*", "reader=")).getStatus()).isEqualTo(404);
        assertThat(open(url.replaceFirst("reader=.*", "reader=" + f.userId(A))).getStatus()).isEqualTo(404);
        assertThat(open(url.replaceFirst("reader=.", "reader=" + (url.contains("reader=A") ? "B" : "A"))).getStatus()).isEqualTo(404);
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

    /** The links someone already holds: in a hike they opened, and to the full photo. */
    private String[] held() throws Exception {
        String s = mvc.perform(get("/api/v1/hikes/" + hike + "/shared").header("Authorization", "Bearer " + b))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String[] urls = {json.readTree(s).get("photos").get(0).get("thumbUrl").asText(), link(b, "thumb"), link(b, "full")};
        for (String url : urls) {
            assertThat(open(url).getStatus()).isEqualTo(200);
            assertThat(url).doesNotContain(f.userId("b@example.com").toString());
        }
        return urls;
    }

    private void stopped(String[] urls) throws Exception {
        for (String url : urls) {
            assertThat(open(url).getStatus()).isEqualTo(404);
        }
    }

    @Test
    void aBlockEitherWayStopsTheLinksOfTheTwoAndOfNobodyElse() throws Exception {
        String others = link(f.register("c@example.com"), "full");
        String[] urls = held();
        UUID owner = f.userId(A);
        UUID reader = f.userId("b@example.com");
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", owner, reader);
        stopped(urls);
        jdbc.update("delete from user_block");
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", reader, owner);
        stopped(urls);
        assertThat(open(others).getStatus()).isEqualTo(200);
    }

    @Test
    void aHikeMadePrivateStopsThem() throws Exception {
        String[] urls = held();
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        stopped(urls);
    }

    @Test
    void theEndOfAFriendshipStopsThem() throws Exception {
        jdbc.update("update hike set visibility = 'FRIENDS' where id = ?", hike);
        new za.kaapspoor.server.hike.ShareFixtures(jdbc).befriend(f.userId(A), f.userId("b@example.com"));
        String[] urls = held();
        jdbc.update("delete from friendship");
        stopped(urls);
    }

    @Test
    void aPhotoAHikeOrAPersonAnAdminHidStopsThem() throws Exception {
        String[] urls = held();
        for (String table : new String[] {"photo", "hike", "app_user"}) {
            UUID id = table.equals("photo") ? photo : table.equals("hike") ? hike : f.userId(A);
            jdbc.update("update " + table + " set hidden_at = now() where id = ?", id);
            stopped(urls);
            jdbc.update("update " + table + " set hidden_at = null where id = ?", id);
        }
        assertThat(open(urls[0]).getStatus()).isEqualTo(200);
    }

    @Test
    void eitherAccountsDeletionStopsThem() throws Exception {
        String[] urls = held();
        jdbc.update("update app_user set deleted_at = now() where email = 'b@example.com'");
        stopped(urls);
        jdbc.update("update app_user set deleted_at = null where email = 'b@example.com'");
        jdbc.update("update app_user set deleted_at = now() where email = ?", A);
        stopped(urls);
    }

    /** An admin who has hidden a reported photo can still look at it, until it is deleted. */
    @Test
    void anAdminsLinkOpensAHiddenPhotoButNotADeletedOne() throws Exception {
        String url = links.forAdmin(photo, "thumb", java.time.Duration.ofHours(1)).url();
        jdbc.update("update photo set hidden_at = now() where id = ?", photo);
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        assertThat(open(url).getStatus()).isEqualTo(200);
        jdbc.update("update photo set deleted_at = now() where id = ?", photo);
        assertThat(open(url).getStatus()).isEqualTo(404);
    }
}
