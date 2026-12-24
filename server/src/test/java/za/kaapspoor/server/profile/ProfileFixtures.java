package za.kaapspoor.server.profile;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.hike.ShareFixtures;

/** One member's requests about another's profile, and hikes put straight into the tables. */
final class ProfileFixtures {

    private final MockMvc mvc;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;
    private final ShareFixtures f;

    ProfileFixtures(MockMvc mvc, ObjectMapper json, JdbcTemplate jdbc) {
        this.mvc = mvc;
        this.json = json;
        this.jdbc = jdbc;
        this.f = new ShareFixtures(jdbc);
    }

    ResultActions ask(String token, UUID id, String what) throws Exception {
        return mvc.perform(get("/api/v1/people/" + id + "/" + what).header("Authorization", "Bearer " + token));
    }

    JsonNode read(String token, UUID id, String what) throws Exception {
        return json.readTree(ask(token, id, what).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    /** The person's hikes as the reader gets them, every page of {@code limit}. */
    List<JsonNode> hikes(String token, UUID id, int limit) throws Exception {
        List<JsonNode> out = new ArrayList<>();
        String next = null;
        do {
            JsonNode page = read(token, id, "hikes?limit=" + limit + (next == null ? "" : "&before=" + next));
            page.get("hikes").forEach(out::add);
            next = page.get("next").isNull() ? null : page.get("next").asText();
        } while (next != null);
        return out;
    }

    /** A finished hike with its ends hidden and a straight track of {@code km} (12.4 km and 860 m up by its own figures). */
    UUID tracked(UUID owner, String visibility, double km) {
        return f.hike(owner, visibility, f.track(owner, ShareFixtures.wkt(ShareFixtures.run(0, 0, km * 1000, 0, 50))));
    }

    void hikedOn(UUID hike, LocalDate day) {
        jdbc.update("update hike set hiked_on = ? where id = ?", day, hike);
    }
}
