package za.kaapspoor.server.premium;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Accounts made the way a person makes one, and the calls the premium tests repeat. */
final class PremiumApi {

    private static final AtomicInteger counter = new AtomicInteger();

    record User(UUID id, String email, String token) {
        String auth() {
            return "Bearer " + token;
        }
    }

    private final MockMvc mvc;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;

    PremiumApi(MockMvc mvc, ObjectMapper json, JdbcTemplate jdbc) {
        this.mvc = mvc;
        this.json = json;
        this.jdbc = jdbc;
    }

    User user(String name) throws Exception {
        String email = "a" + counter.incrementAndGet() + "@premium.example.com";
        String body = mvc.perform(post("/api/v1/auth/register").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", name))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        UUID id = jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
        return new User(id, email, json.readTree(body).get("accessToken").asText());
    }

    /** The role is in the access token, so an admin signs in again after being made one. */
    User admin() throws Exception {
        User u = user("The Owner"); // "Admin" is a name nobody may take
        jdbc.update("update app_user set role = 'ADMIN' where id = ?", u.id());
        String body = mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", u.email(), "password", "correct-horse"))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return new User(u.id(), u.email(), json.readTree(body).get("accessToken").asText());
    }

    ResultActions premium(User u) throws Exception {
        return mvc.perform(get("/api/v1/me/premium").header("Authorization", u.auth()));
    }

    JsonNode premiumOf(User u) throws Exception {
        return json.readTree(premium(u).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    ResultActions postJson(User u, String path, Object body) throws Exception {
        return mvc.perform(post(path).header("Authorization", u.auth()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    JsonNode read(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString());
    }
}
