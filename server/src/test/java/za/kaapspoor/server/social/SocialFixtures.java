package za.kaapspoor.server.social;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import za.kaapspoor.server.hike.ShareFixtures;
import za.kaapspoor.server.photo.PhotoFixtures;

/** Signed-in people and what they say on each other's hikes, for the reaction and comment tests. */
public final class SocialFixtures {

    public record Hiker(UUID id, String token) {}

    public final ShareFixtures share;
    private final MockMvc mvc;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;
    private final PhotoFixtures accounts;

    public SocialFixtures(MockMvc mvc, ObjectMapper json, JdbcTemplate jdbc) {
        this.mvc = mvc;
        this.json = json;
        this.jdbc = jdbc;
        this.share = new ShareFixtures(jdbc);
        this.accounts = new PhotoFixtures(mvc, json, jdbc, null);
    }

    public Hiker hiker(String name) throws Exception {
        String email = name.toLowerCase().replace(' ', '.') + "@example.com";
        String token = accounts.register(email);
        jdbc.update("update app_user set display_name = ? where email = ?", name, email);
        return new Hiker(accounts.userId(email), token);
    }

    public void unverify(Hiker h) {
        jdbc.update("update app_user set email_verified = false where id = ?", h.id());
    }

    public ResultActions call(Hiker who, HttpMethod method, String path) throws Exception {
        return call(who, method, path, null);
    }

    public ResultActions call(Hiker who, HttpMethod method, String path, Object body) throws Exception {
        MockHttpServletRequestBuilder r = request(method, path.startsWith("/api/") ? path : "/api/v1" + path);
        if (who != null) {
            r.header("Authorization", "Bearer " + who.token());
        }
        if (body != null) {
            r.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        }
        return mvc.perform(r);
    }

    public int status(Hiker who, HttpMethod method, String path, Object body) throws Exception {
        return call(who, method, path, body).andReturn().getResponse().getStatus();
    }

    public JsonNode read(Hiker who, String path) throws Exception {
        return body(call(who, HttpMethod.GET, path));
    }

    public JsonNode body(ResultActions r) throws Exception {
        var response = r.andReturn().getResponse();
        if (response.getStatus() >= 300) {
            throw new AssertionError(response.getStatus() + " " + response.getContentAsString(StandardCharsets.UTF_8));
        }
        return json.readTree(response.getContentAsString(StandardCharsets.UTF_8));
    }

    public int react(Hiker who, UUID hike) throws Exception {
        return status(who, HttpMethod.PUT, "/hikes/" + hike + "/reaction", null);
    }

    public ResultActions say(Hiker who, UUID hike, String text) throws Exception {
        return call(who, HttpMethod.POST, "/hikes/" + hike + "/comments", Map.of("body", text));
    }

    /** Posts a comment that must go through; returns its id. */
    public UUID comment(Hiker who, UUID hike, String text) throws Exception {
        return UUID.fromString(body(say(who, hike, text)).get("id").asText());
    }

    public List<String> bodies(Hiker who, UUID hike) throws Exception {
        List<String> out = new java.util.ArrayList<>();
        read(who, "/hikes/" + hike + "/comments").forEach(c -> out.add(c.get("body").asText()));
        return out;
    }

    public int count(String sql, Object... args) {
        return jdbc.queryForObject(sql, Integer.class, args);
    }
}
