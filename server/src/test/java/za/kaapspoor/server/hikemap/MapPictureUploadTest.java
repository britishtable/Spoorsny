package za.kaapspoor.server.hikemap;

import static org.assertj.core.api.Assertions.assertThat;
import static za.kaapspoor.server.hike.ShareFixtures.run;
import static za.kaapspoor.server.hike.ShareFixtures.wkt;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.util.LinkedMultiValueMap;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.hike.ShareFixtures;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

/** The upload as a browser sends it, through a real web server: MockMvc reads no multipart body itself. */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@Import({TestcontainersConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class MapPictureUploadTest {

    @Autowired TestRestTemplate http;
    @Autowired JdbcTemplate jdbc;
    @Autowired InMemoryMediaStore store;

    @BeforeEach
    @AfterEach
    void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    @Test
    void aPictureOfUpToAMegabyteGoesUpAndABiggerOneDoesNot() {
        String token = http.postForObject("/api/v1/auth/register",
                Map.of("email", "up@example.com", "password", "correct-horse", "displayName", "Sam"), JsonNode.class)
                .get("accessToken").asText();
        UUID me = jdbc.queryForObject("update app_user set email_verified = true returning id", UUID.class);
        ShareFixtures f = new ShareFixtures(jdbc);
        UUID hike = f.hike(me, "FRIENDS", f.track(me, wkt(run(0, 0, 0, 3000, 50))));
        HttpHeaders auth = new HttpHeaders();
        auth.setBearerAuth(token);
        String stamp = http.exchange("/api/v1/hikes/" + hike + "/as-friends", HttpMethod.GET, new HttpEntity<>(auth),
                JsonNode.class).getBody().get("stamp").asText();

        assertThat(send(auth, hike, MapPictureApiTest.jpegOf(1_000_000), stamp)).isEqualTo(204);
        byte[] back = http.exchange("/api/v1/hikes/" + hike + "/map-picture/file", HttpMethod.GET, new HttpEntity<>(auth),
                byte[].class).getBody();
        assertThat(back).hasSize(1_000_000);
        assertThat(send(auth, hike, MapPictureApiTest.jpegOf(1_000_001), stamp)).isEqualTo(400);
        assertThat(send(auth, hike, new byte[1_200_000], stamp)).isEqualTo(413);

        // The signal went half-way: the form has no end.
        HttpHeaders cut = new HttpHeaders();
        cut.addAll(auth);
        cut.setContentType(MediaType.parseMediaType("multipart/form-data; boundary=xyz"));
        byte[] half = "--xyz\r\nContent-Disposition: form-data; name=\"image\"; filename=\"m\"\r\n\r\nabc".getBytes();
        assertThat(http.exchange("/api/v1/hikes/" + hike + "/map-picture", HttpMethod.PUT, new HttpEntity<>(half, cut),
                String.class).getStatusCode().value()).isEqualTo(400);
    }

    private int send(HttpHeaders auth, UUID hike, byte[] image, String stamp) {
        LinkedMultiValueMap<String, Object> form = new LinkedMultiValueMap<>();
        form.add("image", new ByteArrayResource(image) {
            @Override
            public String getFilename() {
                return "map.jpg";
            }
        });
        form.add("stamp", stamp);
        HttpHeaders headers = new HttpHeaders();
        headers.addAll(auth);
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        return http.exchange("/api/v1/hikes/" + hike + "/map-picture", HttpMethod.PUT, new HttpEntity<>(form, headers),
                String.class).getStatusCode().value();
    }
}
