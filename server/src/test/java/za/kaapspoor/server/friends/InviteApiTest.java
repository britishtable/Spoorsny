package za.kaapspoor.server.friends;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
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
class InviteApiTest {

    private static final String GONE = "This invite link no longer works. Ask your friend for a new one.";
    private static final long WEEK = 7L * 86400;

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

    private User user(String name, boolean searchable) throws Exception {
        String email = "u" + counter.incrementAndGet() + "@example.com";
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", name))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        UUID id = jdbc.queryForObject("select id from app_user where email = ?", UUID.class, email);
        jdbc.update("update app_user set email_verified = true, searchable = ? where id = ?", searchable, id);
        return new User(id, json.readTree(body).get("accessToken").asText());
    }

    private User user(String name) throws Exception {
        return user(name, true);
    }

    private String invite(User owner) throws Exception {
        return json.readTree(mvc.perform(post("/api/v1/friends/invites")
                        .header("Authorization", "Bearer " + owner.token()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("token").asText();
    }

    private ResultActions redeem(User me, String token) throws Exception {
        return mvc.perform(post("/api/v1/friends/invites/redeem").header("Authorization", "Bearer " + me.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("token", token))));
    }

    private void gone(ResultActions r) throws Exception {
        r.andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(GONE));
    }

    private int count(String table) {
        return jdbc.queryForObject("select count(*) from " + table, Integer.class);
    }

    private void block(User blocker, User blocked) {
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())",
                blocker.id(), blocked.id());
    }

    @Test
    void redeemMakesFriendsAtOnce() throws Exception {
        User owner = user("Olive Owner", false);
        User me = user("Bob Redeemer");
        String token = invite(owner);
        redeem(me, token).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(owner.id().toString()))
                .andExpect(jsonPath("$.relation").value("FRIEND"));
        assertEquals(1, count("friendship"));
    }

    @Test
    void sameLinkWorksForTwoPeople() throws Exception {
        User owner = user("Olive Owner");
        User b = user("Bob Redeemer");
        User c = user("Cara Redeemer");
        String token = invite(owner);
        redeem(b, token).andExpect(status().isOk());
        redeem(c, token).andExpect(status().isOk());
        assertEquals(2, count("friendship"));
    }

    @Test
    void redeemTwiceBySamePersonIsFine() throws Exception {
        User owner = user("Olive Owner");
        User me = user("Bob Redeemer");
        String token = invite(owner);
        redeem(me, token).andExpect(status().isOk());
        redeem(me, token).andExpect(status().isOk()).andExpect(jsonPath("$.relation").value("FRIEND"));
        assertEquals(1, count("friendship"));
    }

    @Test
    void ownLinkIs400() throws Exception {
        User owner = user("Olive Owner");
        redeem(owner, invite(owner)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("That's your own invite link."));
    }

    @Test
    void expiredAfterSevenDaysIs404() throws Exception {
        User owner = user("Olive Owner");
        User me = user("Bob Redeemer");
        User late = user("Late Redeemer");
        Instant start = clock.instant();
        String token = invite(owner);
        clock.set(start.plusSeconds(WEEK - 1));
        redeem(me, token).andExpect(status().isOk());
        clock.set(start.plusSeconds(WEEK));
        gone(redeem(late, token));
        clock.set(start.plusSeconds(WEEK + 1));
        gone(redeem(late, token));
        assertEquals(1, count("friendship"));
    }

    @Test
    void expiresAtIsSevenDaysOut() throws Exception {
        User owner = user("Olive Owner");
        Instant now = clock.instant();
        String body = mvc.perform(post("/api/v1/friends/invites").header("Authorization", "Bearer " + owner.token()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertEquals(now.plusSeconds(WEEK), Instant.parse(json.readTree(body).get("expiresAt").asText()));
    }

    @Test
    void resetKillsEveryLink() throws Exception {
        User owner = user("Olive Owner");
        User me = user("Bob Redeemer");
        String one = invite(owner);
        String two = invite(owner);
        mvc.perform(delete("/api/v1/friends/invites").header("Authorization", "Bearer " + owner.token()))
                .andExpect(status().isNoContent());
        gone(redeem(me, one));
        gone(redeem(me, two));
        assertEquals(0, count("friendship"));
    }

    @Test
    void sixthInviteDropsTheOldest() throws Exception {
        User owner = user("Olive Owner");
        User me = user("Bob Redeemer");
        String first = invite(owner);
        String second = null;
        for (int i = 0; i < 5; i++) {
            clock.advance(1);
            String t = invite(owner);
            if (i == 0) {
                second = t;
            }
        }
        assertEquals(5, count("friend_invite"));
        gone(redeem(me, first));
        redeem(me, second).andExpect(status().isOk());
    }

    @Test
    void expiredInvitesDoNotCountAndAreCleared() throws Exception {
        User owner = user("Olive Owner");
        for (int i = 0; i < 5; i++) {
            invite(owner);
            clock.advance(1);
        }
        clock.advance(WEEK);
        String fresh = invite(owner);
        assertEquals(1, count("friend_invite"));
        redeem(user("Bob Redeemer"), fresh).andExpect(status().isOk());
    }

    @Test
    void blockedEitherWayIs404WithTheSameWords() throws Exception {
        User owner = user("Olive Owner");
        User me = user("Bob Redeemer");
        String token = invite(owner);
        block(owner, me);
        gone(redeem(me, token));
        assertEquals(0, count("friendship"));
    }

    @Test
    void blockedByRedeemerIs404WithTheSameWords() throws Exception {
        User owner = user("Olive Owner");
        User me = user("Bob Redeemer");
        String token = invite(owner);
        block(me, owner);
        gone(redeem(me, token));
        assertEquals(0, count("friendship"));
    }

    @Test
    void deletedOrHiddenOwnersLinkIs404() throws Exception {
        User deleted = user("Dan Deleted");
        User hidden = user("Hilda Hidden");
        User me = user("Bob Redeemer");
        String dt = invite(deleted);
        String ht = invite(hidden);
        jdbc.update("update app_user set deleted_at = now() where id = ?", deleted.id());
        jdbc.update("update app_user set hidden_at = now() where id = ?", hidden.id());
        gone(redeem(me, dt));
        gone(redeem(me, ht));
        assertEquals(0, count("friendship"));
    }

    @Test
    void hiddenRedeemerIs404AndStoresNothing() throws Exception {
        User owner = user("Olive Owner");
        User me = user("Bob Redeemer");
        String token = invite(owner);
        jdbc.update("update app_user set hidden_at = now() where id = ?", me.id());
        gone(redeem(me, token));
        assertEquals(0, count("friendship"));
    }

    @Test
    void garbageTokenIs404() throws Exception {
        User me = user("Bob Redeemer");
        gone(redeem(me, ""));
        gone(redeem(me, "a".repeat(10_000)));
        gone(redeem(me, "not base64 !!! %%"));
        gone(redeem(me, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"));
        mvc.perform(post("/api/v1/friends/invites/redeem").header("Authorization", "Bearer " + me.token())
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value(GONE));
    }

    @Test
    void redeemClearsPendingRequestsBetweenThem() throws Exception {
        User owner = user("Olive Owner");
        User me = user("Bob Redeemer");
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, now())",
                UUID.randomUUID(), me.id(), owner.id());
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, now())",
                UUID.randomUUID(), owner.id(), me.id());
        redeem(me, invite(owner)).andExpect(status().isOk());
        assertEquals(0, count("friend_request"));
        assertEquals(1, count("friendship"));
    }

    @Test
    void tokenIsNotStored() throws Exception {
        User owner = user("Olive Owner");
        String token = invite(owner);
        List<String> columns = jdbc.queryForList(
                "select column_name from information_schema.columns where table_name = 'friend_invite'", String.class);
        assertFalse(columns.isEmpty());
        for (String column : columns) {
            String value = jdbc.queryForObject(
                    "select coalesce(encode(convert_to(\"" + column + "\"::text, 'UTF8'), 'escape'), '') from friend_invite",
                    String.class);
            assertFalse(value.contains(token), column);
        }
        byte[] hash = jdbc.queryForObject("select token_hash from friend_invite", byte[].class);
        assertEquals(32, hash.length);
        assertNotEquals(token, new String(hash));
        assertTrue(token.length() >= 43);
    }
}
