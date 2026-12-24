package za.kaapspoor.server.friends;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class})
@ActiveProfiles("test")
class PeopleSearchApiTest {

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

    private JsonNode search(User caller, String q) throws Exception {
        String body = mvc.perform(get("/api/v1/people/search").param("q", q)
                        .header("Authorization", "Bearer " + caller.token()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body);
    }

    private List<String> names(User caller, String q) throws Exception {
        List<String> out = new ArrayList<>();
        search(caller, q).forEach(n -> out.add(n.get("displayName").asText()));
        return out;
    }

    private void befriend(User a, User b) {
        jdbc.update("insert into friendship (user_a, user_b, created_at)"
                + " values (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now())",
                a.id(), b.id(), a.id(), b.id());
    }

    private void block(User blocker, User blocked) {
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())",
                blocker.id(), blocked.id());
    }

    @Test
    void shorterThanThreeIs400() throws Exception {
        User me = user("Me Myself");
        for (String q : new String[] {"sa", "  s a ", ""}) {
            mvc.perform(get("/api/v1/people/search").param("q", q).header("Authorization", "Bearer " + me.token()))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Type at least 3 characters."));
        }
    }

    @Test
    void hyphenatedNamesAreFoundByEitherPart() throws Exception {
        User me = user("Me Myself");
        user("Jean-Pierre Marais");
        User anne = user("Anne Marie");
        // A non-breaking hyphen, as a phone's keyboard may put in.
        jdbc.update("update app_user set display_name = ? where id = ?", "Anne\u2011Marie Botha", anne.id());
        for (String q : new String[] {"jean", "pierre", "jean-pierre", "jean pierre", "Jean\u2011Pierre", "marais", "pierre mar"}) {
            assertEquals(List.of("Jean-Pierre Marais"), names(me, q), q);
        }
        assertEquals(List.of("Anne\u2011Marie Botha"), names(me, "marie"));
        assertEquals(List.of("Anne\u2011Marie Botha"), names(me, "anne-marie"));
        // A part of a word is still not a match.
        assertEquals(List.of(), names(me, "ierre"));
        // Hyphens are not letters: the three-character minimum is counted without them.
        for (String q : new String[] {"--a", "a-b", "\u2013\u2013\u2013"}) {
            mvc.perform(get("/api/v1/people/search").param("q", q).header("Authorization", "Bearer " + me.token()))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Type at least 3 characters."));
        }
    }

    @Test
    void matchesStartOfAnyWord() throws Exception {
        User me = user("Me Myself");
        user("Sam van Wyk");
        for (String q : new String[] {"sam", "van", "wyk", "VAN"}) {
            assertEquals(List.of("Sam van Wyk"), names(me, q), q);
        }
        assertEquals(List.of(), names(me, "amv"));
        assertEquals(List.of(), names(me, "ykx"));
    }

    @Test
    void unsearchablePeopleAreNeverFound() throws Exception {
        User me = user("Me Myself");
        user("Hidden Harry", false);
        assertEquals(List.of(), names(me, "harry"));
    }

    @Test
    void selfIsNeverFound() throws Exception {
        User me = user("Findable Me");
        assertEquals(List.of(), names(me, "findable"));
    }

    @Test
    void deletedAndHiddenAreNeverFound() throws Exception {
        User me = user("Me Myself");
        User gone = user("Gone Gary");
        User hidden = user("Hidden Hannah");
        jdbc.update("update app_user set deleted_at = now() where id = ?", gone.id());
        jdbc.update("update app_user set hidden_at = now() where id = ?", hidden.id());
        assertEquals(List.of(), names(me, "gary"));
        assertEquals(List.of(), names(me, "hannah"));
    }

    @Test
    void accentsAreIgnored() throws Exception {
        User me = user("Me Myself");
        user("Zoë Botha");
        user("Renée Smit");
        user("Zoe Plain");
        assertEquals(java.util.Set.of("Zoe Plain", "Zoë Botha"), new java.util.HashSet<>(names(me, "zoe")));
        assertEquals(List.of("Renée Smit"), names(me, "renee"));
        assertEquals(java.util.Set.of("Zoe Plain", "Zoë Botha"), new java.util.HashSet<>(names(me, "zoë")));
    }

    @Test
    void capitalAccentedLettersAreFound() throws Exception {
        User me = user("Me Myself");
        user("ÉMILE Dube");
        user("Anna ÖSTER");
        assertEquals(List.of("ÉMILE Dube"), names(me, "emile"));
        assertEquals(List.of("ÉMILE Dube"), names(me, "Émi"));
        assertEquals(List.of("Anna ÖSTER"), names(me, "oste"));
    }

    @Test
    void wildcardsAreLiteral() throws Exception {
        User me = user("Me Myself");
        user("Sam Jones");
        user("100% Pieter");
        assertEquals(List.of(), names(me, "%%%"));
        assertEquals(List.of(), names(me, "s_m"));
        assertEquals(List.of("100% Pieter"), names(me, "100%"));
    }

    @Test
    void blockedEitherWayIsNeverFound() throws Exception {
        User me = user("Me Myself");
        User iBlocked = user("Blocked Bob");
        User blockedMe = user("Blocker Bea");
        block(me, iBlocked);
        block(blockedMe, me);
        assertEquals(List.of(), names(me, "bob"));
        assertEquals(List.of(), names(me, "bea"));
    }

    @Test
    void atMostTwenty() throws Exception {
        User me = user("Me Myself");
        User friend = user("Common Friend");
        befriend(me, friend);
        List<User> people = new ArrayList<>();
        for (int i = 0; i < 25; i++) {
            people.add(user("Pat %02d".formatted(i)));
        }
        // The last two share a friend with me, so they sort first despite their names.
        befriend(people.get(24), friend);
        befriend(people.get(23), friend);
        List<String> found = names(me, "pat");
        assertEquals(20, found.size());
        assertEquals("Pat 23", found.get(0));
        assertEquals("Pat 24", found.get(1));
        assertEquals("Pat 00", found.get(2));
        assertEquals("Pat 17", found.get(19));
    }

    @Test
    void mutualFriendsAreCounted() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        User c = user("Carol Mutual");
        User d = user("Dave Mutual");
        befriend(a, c);
        befriend(b, c);
        assertEquals(1, search(a, "bob").get(0).get("mutualFriends").asInt());
        befriend(a, d);
        befriend(b, d);
        assertEquals(2, search(a, "bob").get(0).get("mutualFriends").asInt());
        block(d, a);
        assertEquals(1, search(a, "bob").get(0).get("mutualFriends").asInt());
    }

    @Test
    void relationIsReported() throws Exception {
        User me = user("Me Myself");
        User friend = user("Friend Fran");
        User sent = user("Sent Sally");
        User received = user("Received Rob");
        User declinedByMe = user("Declined Dan");
        User declinedMe = user("Refused Ruth");
        User stranger = user("Stranger Stu");
        befriend(me, friend);
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (gen_random_uuid(), ?, ?, now())",
                me.id(), sent.id());
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (gen_random_uuid(), ?, ?, now())",
                received.id(), me.id());
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at, declined_at)"
                + " values (gen_random_uuid(), ?, ?, now(), now())", declinedByMe.id(), me.id());
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at, declined_at)"
                + " values (gen_random_uuid(), ?, ?, now(), now())", me.id(), declinedMe.id());
        assertEquals("FRIEND", search(me, "fran").get(0).get("relation").asText());
        assertEquals("REQUEST_SENT", search(me, "sally").get(0).get("relation").asText());
        assertEquals("REQUEST_RECEIVED", search(me, "rob").get(0).get("relation").asText());
        assertEquals("NONE", search(me, "dan").get(0).get("relation").asText());
        assertEquals("REQUEST_SENT", search(me, "ruth").get(0).get("relation").asText());
        assertEquals("NONE", search(me, "stu").get(0).get("relation").asText());
    }

    @Test
    void thirtyFirstSearchInAMinuteIs429() throws Exception {
        User me = user("Me Myself");
        for (int i = 0; i < 30; i++) {
            search(me, "nobody");
        }
        mvc.perform(get("/api/v1/people/search").param("q", "nobody").header("Authorization", "Bearer " + me.token()))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.detail").value("Too many searches. Try again in a minute."));
        clock.advance(61);
        search(me, "nobody");
    }

    @Test
    void signedOutIs401() throws Exception {
        mvc.perform(get("/api/v1/people/search").param("q", "sam")).andExpect(status().isUnauthorized());
    }
}
