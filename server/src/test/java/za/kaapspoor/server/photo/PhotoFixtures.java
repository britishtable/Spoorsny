package za.kaapspoor.server.photo;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

/** Users, hikes and photos made through the API, for the photo tests and their neighbours. */
public final class PhotoFixtures {

    private final MockMvc mvc;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;
    private final InMemoryMediaStore store;

    public PhotoFixtures(MockMvc mvc, ObjectMapper json, JdbcTemplate jdbc, InMemoryMediaStore store) {
        this.mvc = mvc;
        this.json = json;
        this.jdbc = jdbc;
        this.store = store;
    }

    /** A verified account (uploads need one). */
    public String register(String email) throws Exception {
        String token = registerUnverified(email);
        jdbc.update("update app_user set email_verified = true where email = ?", email);
        return token;
    }

    public String registerUnverified(String email) throws Exception {
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", "Sam"))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("accessToken").asText();
    }

    public UUID userId(String email) {
        return jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
    }

    public ObjectNode hikeBody(String visibility, Instant updatedAt, boolean finished) {
        ObjectNode n = json.createObjectNode();
        n.putNull("routeId");
        n.putNull("date");
        n.put("notes", "");
        n.put("title", "Tokai loop");
        n.put("visibility", visibility);
        n.putNull("plan");
        if (finished) {
            n.put("startedAt", updatedAt.minusSeconds(7200).toString());
            n.put("finishedAt", updatedAt.minusSeconds(60).toString());
        } else {
            n.putNull("startedAt");
            n.putNull("finishedAt");
        }
        n.put("updatedAt", updatedAt.toString());
        n.put("deleted", false);
        return n;
    }

    /** A finished hike, shared as given. */
    public UUID hike(String token, String visibility, Instant updatedAt) throws Exception {
        UUID id = UUID.randomUUID();
        putHike(token, id, hikeBody(visibility, updatedAt, true)).andExpect(status().isOk());
        return id;
    }

    public ResultActions putHike(String token, UUID id, ObjectNode body) throws Exception {
        return mvc.perform(put("/api/v1/hikes/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    public void deleteHike(String token, UUID id, Instant updatedAt) throws Exception {
        ObjectNode b = hikeBody("FRIENDS", updatedAt, true);
        b.put("deleted", true);
        putHike(token, id, b).andExpect(status().isOk());
    }

    /** Asks for the photo's two signed PUTs, declaring its hike and both sizes. */
    public ResultActions upload(String token, UUID id, UUID hikeId, long fullBytes, long thumbBytes) throws Exception {
        ObjectNode b = json.createObjectNode();
        b.put("hikeId", hikeId.toString());
        b.put("fullBytes", fullBytes);
        b.put("thumbBytes", thumbBytes);
        return mvc.perform(post("/api/v1/photos/" + id + "/upload")
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(b)));
    }

    public static String key(UUID user, UUID photo, String size) {
        return "photos/" + user + "/" + photo + "/" + size;
    }

    public void plant(UUID user, UUID photo, long fullBytes, long thumbBytes, Instant at) {
        store.put(key(user, photo, "full"), fullBytes, at);
        store.put(key(user, photo, "thumb"), thumbBytes, at);
    }

    public ObjectNode photoBody(UUID hikeId, Instant updatedAt) {
        ObjectNode n = json.createObjectNode();
        n.put("hikeId", hikeId.toString());
        n.put("description", "The view from the top");
        n.put("takenAt", updatedAt.minusSeconds(3600).toString());
        n.putArray("pin").add(18.42).add(-33.95);
        n.put("pinAlongM", 1234.5);
        n.put("width", 1600);
        n.put("height", 1200);
        n.put("updatedAt", updatedAt.toString());
        n.put("deleted", false);
        return n;
    }

    public ResultActions putPhoto(String token, UUID id, ObjectNode body) throws Exception {
        return mvc.perform(put("/api/v1/photos/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    public JsonNode putPhotoOk(String token, UUID id, ObjectNode body) throws Exception {
        String s = putPhoto(token, id, body).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    /** Plants both files and records the photo. */
    public UUID photo(String token, String email, UUID hikeId, Instant at, long fullBytes, long thumbBytes)
            throws Exception {
        UUID id = UUID.randomUUID();
        plant(userId(email), id, fullBytes, thumbBytes, at);
        putPhotoOk(token, id, photoBody(hikeId, at));
        return id;
    }

    public JsonNode feed(String token, String query) throws Exception {
        String s = mvc.perform(get("/api/v1/photos" + query).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }
}
