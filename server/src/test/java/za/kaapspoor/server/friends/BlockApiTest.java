package za.kaapspoor.server.friends;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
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
class BlockApiTest {

    private static final String NOT_FOUND = "We couldn't find that person.";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    private final AtomicInteger counter = new AtomicInteger();

    @BeforeEach
    void clean() {
        clock.reset();
        TestData.wipe(jdbc);
    }

    private record User(UUID id, String token) {}

    private User user(String name) throws Exception {
        String email = "u" + counter.incrementAndGet() + "@example.com";
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", name))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        UUID id = jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
        jdbc.update("update app_user set email_verified = true, searchable = true where id = ?", id);
        return new User(id, json.readTree(body).get("accessToken").asText());
    }

    private String auth(User u) {
        return "Bearer " + u.token();
    }

    private ResultActions send(User from, User to) throws Exception {
        return mvc.perform(post("/api/v1/friends/requests").header("Authorization", auth(from))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("userId", to.id()))));
    }

    private void accept(User me, User from) throws Exception {
        String id = requestId(me, "incoming", from);
        mvc.perform(post("/api/v1/friends/requests/" + id + "/accept").header("Authorization", auth(me)))
                .andExpect(status().isNoContent());
    }

    private void befriend(User a, User b) throws Exception {
        send(a, b).andExpect(status().isOk());
        accept(b, a);
    }

    private JsonNode overview(User me) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/friends").header("Authorization", auth(me)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private String requestId(User me, String list, User other) throws Exception {
        for (JsonNode r : overview(me).get(list)) {
            if (r.get("person").get("id").asText().equals(other.id().toString())) {
                return r.get("id").asText();
            }
        }
        throw new AssertionError("no request with " + other.id());
    }

    private List<String> ids(JsonNode list, boolean wrapped) {
        List<String> out = new ArrayList<>();
        list.forEach(n -> out.add((wrapped ? n.get("person") : n).get("id").asText()));
        return out;
    }

    private List<String> searchIds(User caller, String q) throws Exception {
        String body = mvc.perform(get("/api/v1/people/search").param("q", q).header("Authorization", auth(caller)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        List<String> out = new ArrayList<>();
        json.readTree(body).forEach(n -> out.add(n.get("id").asText()));
        return out;
    }

    private ResultActions block(User me, UUID target) throws Exception {
        return mvc.perform(put("/api/v1/blocks/" + target).header("Authorization", auth(me)));
    }

    private void unblock(User me, UUID target) throws Exception {
        mvc.perform(delete("/api/v1/blocks/" + target).header("Authorization", auth(me)))
                .andExpect(status().isNoContent());
    }

    private int count(String table) {
        return jdbc.queryForObject("select count(*) from " + table, Integer.class);
    }

    @Test
    void blockRemovesFriendshipBothWays() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        befriend(a, b);
        assertEquals(1, count("friendship"));
        block(a, b.id()).andExpect(status().isNoContent());
        assertEquals(0, count("friendship"));
        assertTrue(overview(a).get("friends").isEmpty());
        assertTrue(overview(b).get("friends").isEmpty());
        assertEquals(1, count("user_block"));
    }

    @Test
    void blockedPersonSeesNothingChange() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        send(b, a).andExpect(status().isOk());
        block(a, b.id()).andExpect(status().isNoContent());

        assertEquals(List.of(a.id().toString()), ids(overview(b).get("outgoing"), true));
        assertTrue(overview(a).get("incoming").isEmpty());
        assertFalse(searchIds(b, "Annie").contains(a.id().toString()));
        // The request is kept, marked declined: it still looks waiting to B.
        assertNotNull(jdbc.queryForObject("select declined_at from friend_request where from_user = ? and to_user = ?",
                Timestamp.class, b.id(), a.id()));
        send(b, a).andExpect(status().isOk()).andExpect(jsonPath("$.relation").value("REQUEST_SENT"));

        unblock(a, b.id());
        assertEquals(0, count("friendship"));
        assertTrue(overview(a).get("incoming").isEmpty());
        assertEquals(1, count("friend_request"));
    }

    @Test
    void blockedPersonWithNoRequestGetsTheUsual404OnANewRequest() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        block(a, b.id()).andExpect(status().isNoContent());
        send(b, a).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        assertEquals(0, count("friend_request"));
    }

    @Test
    void anEarlierDeclineKeepsItsTime() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        send(b, a).andExpect(status().isOk());
        jdbc.update("update friend_request set declined_at = '2026-01-01T00:00:00Z'");
        block(a, b.id()).andExpect(status().isNoContent());
        assertEquals(java.time.Instant.parse("2026-01-01T00:00:00Z"),
                jdbc.queryForObject("select declined_at from friend_request", Timestamp.class).toInstant());
    }

    @Test
    void blockersOwnRequestIsWithdrawn() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        send(a, b).andExpect(status().isOk());
        block(a, b.id()).andExpect(status().isNoContent());
        assertEquals(0, count("friend_request"));
        assertTrue(overview(b).get("incoming").isEmpty());
        assertTrue(overview(a).get("outgoing").isEmpty());
    }

    @Test
    void unblockDoesNotRestoreFriendship() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        befriend(a, b);
        block(a, b.id()).andExpect(status().isNoContent());
        unblock(a, b.id());
        assertEquals(0, count("user_block"));
        assertEquals(0, count("friendship"));
        assertTrue(overview(a).get("friends").isEmpty());
        assertTrue(searchIds(a, "Bobby").contains(b.id().toString()));
        assertTrue(searchIds(b, "Annie").contains(a.id().toString()));
        send(a, b).andExpect(status().isOk()).andExpect(jsonPath("$.relation").value("REQUEST_SENT"));
        send(b, a).andExpect(status().isOk()).andExpect(jsonPath("$.relation").value("FRIEND"));
    }

    @Test
    void blockingSelfOrAStrangerIdIs404() throws Exception {
        User a = user("Annie");
        block(a, a.id()).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        block(a, UUID.randomUUID()).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        User gone = user("Gone");
        jdbc.update("update app_user set deleted_at = now() where id = ?", gone.id());
        block(a, gone.id()).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        assertEquals(0, count("user_block"));
    }

    @Test
    void blockTwiceIsFine() throws Exception {
        User a = user("Annie");
        User b = user("Bobby");
        block(a, b.id()).andExpect(status().isNoContent());
        block(a, b.id()).andExpect(status().isNoContent());
        assertEquals(1, count("user_block"));
    }

    @Test
    void blocksAreListedByName() throws Exception {
        User a = user("Annie");
        User zed = user("zed");
        User bea = user("Bea");
        User gone = user("Gone");
        for (User u : List.of(zed, bea, gone)) {
            block(a, u.id()).andExpect(status().isNoContent());
        }
        jdbc.update("update app_user set deleted_at = now(), display_name = 'Gone' where id = ?", gone.id());
        mvc.perform(get("/api/v1/blocks").header("Authorization", auth(a)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].displayName").value("Bea"))
                .andExpect(jsonPath("$[0].id").value(bea.id().toString()))
                .andExpect(jsonPath("$[0].initials").value("B"))
                .andExpect(jsonPath("$[1].displayName").value("Former member"))
                .andExpect(jsonPath("$[2].displayName").value("zed"));
        // Only my own blocks are listed.
        mvc.perform(get("/api/v1/blocks").header("Authorization", auth(zed)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }
}
