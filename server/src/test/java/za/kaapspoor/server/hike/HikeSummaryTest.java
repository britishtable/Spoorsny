package za.kaapspoor.server.hike;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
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

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class})
@ActiveProfiles("test")
class HikeSummaryTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    @BeforeEach
    void clean() {
        clock.reset();
        TestData.wipe(jdbc);
    }

    private String register() throws Exception {
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "email", "a@example.com", "password", "correct-horse", "displayName", "Sam"))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("accessToken").asText();
    }

    private ObjectNode body(Instant updatedAt) {
        ObjectNode n = json.createObjectNode();
        n.put("title", "Kloof walk");
        n.put("notes", "n");
        n.put("visibility", "PRIVATE");
        n.put("updatedAt", updatedAt.toString());
        n.put("deleted", false);
        return n;
    }

    private JsonNode summary() throws Exception {
        return json.readTree("""
                {"version":1,"planned":null,
                 "actual":{"distanceM":5120,"ascentM":310,"elapsedS":7200,"movingS":6100,"stoppedS":1100},
                 "pace":1.2,"passed":[{"name":"Saddle","kind":"saddle","at":null}],
                 "shape":[[[18.40311,-33.96222],[18.404,-33.963]]],"routeLine":null,
                 "profile":[{"distanceM":0,"elevationM":120}]}
                """);
    }

    private ResultActions putRaw(String token, UUID id, ObjectNode body) throws Exception {
        return mvc.perform(put("/api/v1/hikes/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    private JsonNode putOk(String token, UUID id, ObjectNode body) throws Exception {
        String s = putRaw(token, id, body).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    private JsonNode fed(String token) throws Exception {
        String s = mvc.perform(get("/api/v1/hikes").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(s).get("hikes").get(0);
    }

    private Integer storedSummaries() {
        return jdbc.queryForObject("select count(*) from hike where summary is not null", Integer.class);
    }

    @Test
    void summaryRoundTrips() throws Exception {
        String t = register();
        ObjectNode b = body(clock.instant());
        b.set("summary", summary());
        assertEquals(summary(), putOk(t, UUID.randomUUID(), b).get("summary"));
        assertEquals(summary(), fed(t).get("summary"));
    }

    @Test
    void aHikeWithoutASummaryHasNone() throws Exception {
        String t = register();
        // A field this server doesn't know is ignored: how a server from before summaries takes one.
        ObjectNode b = body(clock.instant()).put("fromANewerBuild", true);
        assertTrue(putOk(t, UUID.randomUUID(), b).get("summary").isNull());
        assertTrue(fed(t).get("summary").isNull());
        assertEquals(0, storedSummaries());
    }

    @Test
    void aWriteWithoutASummaryKeepsTheStoredOne() throws Exception {
        String t = register();
        UUID id = UUID.randomUUID();
        ObjectNode b = body(clock.instant());
        b.set("summary", summary());
        putOk(t, id, b);
        clock.advance(1);
        assertEquals(summary(), putOk(t, id, body(clock.instant()).put("notes", "edited")).get("summary"));
        clock.advance(1);
        ObjectNode explicitNull = body(clock.instant());
        explicitNull.putNull("summary");
        assertEquals(summary(), putOk(t, id, explicitNull).get("summary"));
    }

    @Test
    void summaryOver64KbIs400() throws Exception {
        String t = register();
        ObjectNode b = body(clock.instant());
        b.putObject("summary").put("version", 1).put("padding", "x".repeat(70 * 1024));
        putRaw(t, UUID.randomUUID(), b)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A hike summary can be at most 64 KB."));
        assertEquals(0, jdbc.queryForObject("select count(*) from hike", Integer.class));
    }

    @Test
    void theCapCountsBytes() throws Exception {
        String t = register();
        // {"padding":""} is 14 bytes; "é" is one character and two bytes.
        ObjectNode under = body(clock.instant());
        under.putObject("summary").put("padding", "é".repeat((65536 - 14) / 2));
        putRaw(t, UUID.randomUUID(), under).andExpect(status().isOk());
        ObjectNode over = body(clock.instant());
        over.putObject("summary").put("padding", "é".repeat((65536 - 14) / 2 + 1));
        putRaw(t, UUID.randomUUID(), over).andExpect(status().isBadRequest());
    }

    @Test
    void deletingTheHikeDropsTheSummary() throws Exception {
        String t = register();
        UUID id = UUID.randomUUID();
        ObjectNode b = body(clock.instant());
        b.set("summary", summary());
        putOk(t, id, b);
        clock.advance(1);
        ObjectNode del = body(clock.instant()).put("deleted", true);
        del.set("summary", summary());
        assertTrue(putOk(t, id, del).get("summary").isNull());
        assertEquals(0, storedSummaries());
    }

    @Test
    void deletingTheAccountDropsTheSummaryOfAKeptReview() throws Exception {
        String t = register();
        ObjectNode b = body(clock.instant());
        b.set("summary", summary());
        b.putObject("review").put("enjoyment", 4);
        putOk(t, UUID.randomUUID(), b);
        mvc.perform(post("/api/v1/me/deletion")
                        .header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"correct-horse\",\"removeContributions\":false}"))
                .andExpect(status().isNoContent());
        assertEquals(1, jdbc.queryForObject("select count(*) from hike", Integer.class));
        assertEquals(0, storedSummaries());
    }
}
