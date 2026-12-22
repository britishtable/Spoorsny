package za.kaapspoor.server.note;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Map;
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
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;

/** A route's private planning notes, kept on the account so a new phone gets them back. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class})
@ActiveProfiles("test")
class RouteNoteApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    @BeforeEach
    void clean() {
        clock.reset();
        TestData.wipe(jdbc);
        jdbc.update("delete from route where id in ('n-1', 'n-2')");
        jdbc.update("insert into route (id, title, area, updated_at) values ('n-1', 'N1', '{Cape Town}', now())");
        jdbc.update("insert into route (id, title, area, updated_at) values ('n-2', 'N2', '{Cape Town}', now())");
    }

    private String register(String email) throws Exception {
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", "Sam"))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("accessToken").asText();
    }

    private ObjectNode body(String notes, Instant updatedAt) {
        ObjectNode n = json.createObjectNode();
        n.put("notes", notes);
        n.putNull("plan");
        n.put("updatedAt", updatedAt.toString());
        return n;
    }

    private ResultActions putRaw(String token, String routeId, ObjectNode body) throws Exception {
        return mvc.perform(put("/api/v1/route-notes/" + routeId)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    private JsonNode putOk(String token, String routeId, ObjectNode body) throws Exception {
        return json.readTree(putRaw(token, routeId, body).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
    }

    private JsonNode feed(String token, long since) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/route-notes?since=" + since).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    @Test
    void putThenFeedReturnsTheNotesAndPlan() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("Start early; water at the stream", clock.instant());
        ObjectNode plan = b.putObject("plan");
        plan.put("main", "n-1");
        plan.put("reversed", true);
        JsonNode n = putOk(t, "n-1", b);
        assertEquals("n-1", n.get("routeId").asText());
        assertEquals("Start early; water at the stream", n.get("notes").asText());
        assertEquals(true, n.get("plan").get("reversed").asBoolean());
        assertEquals(1, n.get("revision").asLong());

        JsonNode f = feed(t, 0);
        assertEquals(1, f.get("notes").size());
        assertEquals(1, f.get("next").asLong());
        assertEquals(false, f.get("hasMore").asBoolean());
        assertEquals(0, feed(t, 1).get("notes").size());
    }

    @Test
    void anOlderWriteNeverReplacesANewerOne() throws Exception {
        String t = register("a@example.com");
        putOk(t, "n-1", body("newer", clock.instant()));
        JsonNode n = putOk(t, "n-1", body("older", clock.instant().minusSeconds(60)));
        assertEquals("newer", n.get("notes").asText());
        assertEquals(1, feed(t, 0).get("notes").size());
    }

    @Test
    void aLaterEditMovesTheNoteUpTheFeed() throws Exception {
        String t = register("a@example.com");
        putOk(t, "n-1", body("one", clock.instant().minusSeconds(10)));
        putOk(t, "n-2", body("two", clock.instant().minusSeconds(5)));
        putOk(t, "n-1", body("one, edited", clock.instant()));
        JsonNode f = feed(t, 2);
        assertEquals(1, f.get("notes").size());
        assertEquals("one, edited", f.get("notes").get(0).get("notes").asText());
    }

    @Test
    void notesArePrivateToTheirOwner() throws Exception {
        String a = register("a@example.com");
        String b = register("b@example.com");
        putOk(a, "n-1", body("mine", clock.instant()));
        assertEquals(0, feed(b, 0).get("notes").size());
        putOk(b, "n-1", body("theirs", clock.instant()));
        assertEquals("mine", feed(a, 0).get("notes").get(0).get("notes").asText());
    }

    @Test
    void refusesUnknownRoutesLongNotesAndNoSignIn() throws Exception {
        String t = register("a@example.com");
        putRaw(t, "no-such-route", body("x", clock.instant())).andExpect(status().isBadRequest());
        putRaw(t, "n-1", body("x".repeat(5001), clock.instant())).andExpect(status().isBadRequest());
        ObjectNode noTime = body("x", clock.instant());
        noTime.remove("updatedAt");
        putRaw(t, "n-1", noTime).andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/route-notes")).andExpect(status().isUnauthorized());
    }

    @Test
    void aFutureClockIsClampedToTheServersNow() throws Exception {
        String t = register("a@example.com");
        JsonNode n = putOk(t, "n-1", body("x", clock.instant().plusSeconds(3600)));
        assertTrue(!Instant.parse(n.get("updatedAt").asText()).isAfter(clock.instant()));
    }

    @Test
    void deletingTheAccountDeletesTheNotes() throws Exception {
        String t = register("a@example.com");
        putOk(t, "n-1", body("x", clock.instant()));
        mvc.perform(post("/api/v1/me/deletion").header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"correct-horse\",\"removeContributions\":false}"))
                .andExpect(status().is2xxSuccessful());
        assertEquals(0, jdbc.queryForObject("select count(*) from route_note", Integer.class));
    }
}
