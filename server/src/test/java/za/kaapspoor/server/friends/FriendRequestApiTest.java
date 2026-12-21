package za.kaapspoor.server.friends;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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
class FriendRequestApiTest {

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

    private ResultActions send(User from, User to) throws Exception {
        return mvc.perform(post("/api/v1/friends/requests").header("Authorization", "Bearer " + from.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("userId", to.id()))));
    }

    private void sendOk(User from, User to, String relation) throws Exception {
        send(from, to).andExpect(status().isOk()).andExpect(jsonPath("$.relation").value(relation))
                .andExpect(jsonPath("$.id").value(to.id().toString()));
    }

    private JsonNode overview(User me) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1/friends").header("Authorization", "Bearer " + me.token()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private List<String> ids(JsonNode list, boolean wrapped) {
        List<String> out = new ArrayList<>();
        list.forEach(n -> out.add((wrapped ? n.get("person") : n).get("id").asText()));
        return out;
    }

    private String requestId(User me, String list, User other) throws Exception {
        for (JsonNode r : overview(me).get(list)) {
            if (r.get("person").get("id").asText().equals(other.id().toString())) {
                return r.get("id").asText();
            }
        }
        throw new AssertionError("no request with " + other.id());
    }

    private ResultActions act(String method, User me, String path) throws Exception {
        var builder = method.equals("DELETE") ? delete("/api/v1/friends" + path) : post("/api/v1/friends" + path);
        return mvc.perform(builder.header("Authorization", "Bearer " + me.token()));
    }

    private int count(String table) {
        return jdbc.queryForObject("select count(*) from " + table, Integer.class);
    }

    private void block(User blocker, User blocked) {
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())",
                blocker.id(), blocked.id());
    }

    private void expectNotFound(ResultActions r) throws Exception {
        r.andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
    }

    @Test
    void requestThenAcceptMakesFriends() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(List.of(b.id().toString()), ids(overview(a).get("outgoing"), true));
        assertEquals(List.of(a.id().toString()), ids(overview(b).get("incoming"), true));
        String id = requestId(b, "incoming", a);
        act("POST", b, "/requests/" + id + "/accept").andExpect(status().isNoContent());
        for (User[] pair : new User[][] {{a, b}, {b, a}}) {
            JsonNode o = overview(pair[0]);
            assertEquals(List.of(pair[1].id().toString()), ids(o.get("friends"), false));
            assertEquals(0, o.get("incoming").size());
            assertEquals(0, o.get("outgoing").size());
        }
    }

    @Test
    void declineIsSilent() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        act("POST", b, "/requests/" + requestId(b, "incoming", a) + "/decline").andExpect(status().isNoContent());
        assertEquals(List.of(b.id().toString()), ids(overview(a).get("outgoing"), true));
        assertEquals(0, overview(b).get("incoming").size());
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(1, count("friend_request"));
        assertEquals(0, overview(b).get("incoming").size());
        assertEquals(0, overview(a).get("friends").size());
    }

    @Test
    void crossRequestsBecomeFriendsAtOnce() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        sendOk(b, a, "FRIEND");
        assertEquals(1, count("friendship"));
        assertEquals(0, count("friend_request"));
        sendOk(a, b, "FRIEND");
        assertEquals(1, count("friendship"));
    }

    @Test
    void requestToUnsearchablePersonIs404() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target", false);
        expectNotFound(send(a, b));
        assertEquals(0, count("friend_request"));
    }

    @Test
    void requestToSelfIs404() throws Exception {
        User a = user("Alice Caller");
        expectNotFound(send(a, a));
    }

    @Test
    void requestToMissingDeletedOrHiddenIs404() throws Exception {
        User a = user("Alice Caller");
        User gone = user("Gone Gary");
        User hidden = user("Hidden Hannah");
        jdbc.update("update app_user set deleted_at = now() where id = ?", gone.id());
        jdbc.update("update app_user set hidden_at = now() where id = ?", hidden.id());
        expectNotFound(send(a, gone));
        expectNotFound(send(a, hidden));
        expectNotFound(send(a, new User(UUID.randomUUID(), "")));
    }

    @Test
    void requestWhenIBlockedThemIs404() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        block(a, b);
        expectNotFound(send(a, b));
    }

    @Test
    void requestWhenTheyBlockedMeIs404() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        block(b, a);
        expectNotFound(send(a, b));
    }

    @Test
    void unsearchablePersonCanStillBeAnsweredBack() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target", false);
        sendOk(b, a, "REQUEST_SENT");
        sendOk(a, b, "FRIEND");
        assertEquals(1, count("friendship"));
    }

    @Test
    void hiddenSendersRequestGoesNowhere() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        jdbc.update("update app_user set hidden_at = now() where id = ?", a.id());
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(0, count("friend_request"));
        assertEquals(0, overview(b).get("incoming").size());
    }

    @Test
    void alreadyFriendsIsFriendAndNoChange() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        act("POST", b, "/requests/" + requestId(b, "incoming", a) + "/accept").andExpect(status().isNoContent());
        sendOk(a, b, "FRIEND");
        sendOk(b, a, "FRIEND");
        assertEquals(1, count("friendship"));
        assertEquals(0, overview(a).get("outgoing").size());
    }

    @Test
    void repeatRequestIsOneRow() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(1, count("friend_request"));
    }

    @Test
    void twentyFirstWaitingRequestIs409() throws Exception {
        User a = user("Alice Caller");
        for (int i = 0; i < 20; i++) {
            sendOk(a, user("Target %02d".formatted(i)), "REQUEST_SENT");
        }
        send(a, user("Target 21")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("You have 20 requests waiting. Cancel one, or wait for an answer."));
        assertEquals(20, count("friend_request"));
    }

    @Test
    void aDeclinedRequestCountsUntilItIsCancelled() throws Exception {
        User a = user("Alice Caller");
        User first = null;
        for (int i = 0; i < 20; i++) {
            User t = user("Target %02d".formatted(i));
            first = first == null ? t : first;
            sendOk(a, t, "REQUEST_SENT");
        }
        act("POST", first, "/requests/" + requestId(first, "incoming", a) + "/decline").andExpect(status().isNoContent());
        User next = user("Target 21");
        send(a, next).andExpect(status().isConflict());
        // A decline looks like waiting, however old: the cap must not tell the sender it was declined.
        clock.advance(31L * 86400);
        send(a, next).andExpect(status().isConflict());
        act("DELETE", a, "/requests/" + requestId(a, "outgoing", first)).andExpect(status().isNoContent());
        sendOk(a, next, "REQUEST_SENT");
    }

    private void declineThenCancel(User a, User b) throws Exception {
        sendOk(a, b, "REQUEST_SENT");
        act("POST", b, "/requests/" + requestId(b, "incoming", a) + "/decline").andExpect(status().isNoContent());
        act("DELETE", a, "/requests/" + requestId(a, "outgoing", b)).andExpect(status().isNoContent());
        assertEquals(0, overview(a).get("outgoing").size());
    }

    @Test
    void declineThenCancelThenAskAgainStaysSilent() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        declineThenCancel(a, b);
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(0, overview(b).get("incoming").size());
        assertEquals(List.of(b.id().toString()), ids(overview(a).get("outgoing"), true));
        assertEquals(1, count("friend_request"));
        // And again: the same answer every time, and still nothing for Bob.
        act("DELETE", a, "/requests/" + requestId(a, "outgoing", b)).andExpect(status().isNoContent());
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(0, overview(b).get("incoming").size());
    }

    @Test
    void afterACancelTheOtherAskingMakesAPlainRequest() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        declineThenCancel(a, b);
        sendOk(b, a, "REQUEST_SENT");
        assertEquals(0, count("friendship"));
        assertEquals(List.of(b.id().toString()), ids(overview(a).get("incoming"), true));
    }

    @Test
    void aCancelledDeclineOlderThanThirtyDaysCanBeAskedAfresh() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        declineThenCancel(a, b);
        clock.advance(31L * 86400);
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(List.of(a.id().toString()), ids(overview(b).get("incoming"), true));
        assertEquals(1, count("friend_request"));
    }

    private void blockByApi(User blocker, User blocked) throws Exception {
        mvc.perform(put("/api/v1/blocks/" + blocked.id()).header("Authorization", "Bearer " + blocker.token()))
                .andExpect(status().isNoContent());
    }

    @Test
    void afterBlockingSomeoneWhoDeclinedAskingAgainIs404() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        act("POST", b, "/requests/" + requestId(b, "incoming", a) + "/decline").andExpect(status().isNoContent());
        blockByApi(a, b);
        expectNotFound(send(a, b));
        assertEquals(0, overview(a).get("outgoing").size());
    }

    @Test
    void afterBlockingSomeoneWhoNeverAnsweredAskingAgainIs404() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        blockByApi(a, b);
        expectNotFound(send(a, b));
        assertEquals(0, overview(a).get("outgoing").size());
    }

    @Test
    void aCancelledDeclineDoesNotGetPastTheOtherPersonsBlockOrSearchOff() throws Exception {
        for (String change : List.of("block", "search off", "hidden")) {
            TestData.wipe(jdbc);
            User a = user("Alice Caller");
            User b = user("Bob Target");
            User c = user("Carol Never");
            declineThenCancel(a, b);
            // Carol never answered, and Alice cancelled: no row is left.
            sendOk(a, c, "REQUEST_SENT");
            act("DELETE", a, "/requests/" + requestId(a, "outgoing", c)).andExpect(status().isNoContent());
            for (User other : new User[] {b, c}) {
                switch (change) {
                    case "block" -> blockByApi(other, a);
                    case "search off" -> jdbc.update("update app_user set searchable = false where id = ?", other.id());
                    default -> jdbc.update("update app_user set hidden_at = now() where id = ?", other.id());
                }
            }
            // Bob, who declined, and Carol, who did not, must answer alike.
            expectNotFound(send(a, b));
            expectNotFound(send(a, c));
            assertEquals(0, overview(a).get("outgoing").size(), change);
        }
    }

    @Test
    void addFriendOnSomeoneWhoAskedMakesFriendsEvenAfterMyCancelledDecline() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        declineThenCancel(a, b);
        sendOk(b, a, "REQUEST_SENT");
        sendOk(a, b, "FRIEND");
        assertEquals(1, count("friendship"));
        assertEquals(0, count("friend_request"));
    }

    @Test
    void removingOrBlockingDoesNotClearADecline() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        act("POST", b, "/requests/" + requestId(b, "incoming", a) + "/decline").andExpect(status().isNoContent());
        // "Remove friend" on someone who is not a friend must not wipe their decline.
        act("DELETE", a, "/" + b.id()).andExpect(status().isNoContent());
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(0, overview(b).get("incoming").size());
        // Nor may blocking and unblocking them.
        mvc.perform(put("/api/v1/blocks/" + b.id()).header("Authorization", "Bearer " + a.token()))
                .andExpect(status().isNoContent());
        mvc.perform(delete("/api/v1/blocks/" + b.id()).header("Authorization", "Bearer " + a.token()))
                .andExpect(status().isNoContent());
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(0, overview(b).get("incoming").size());
    }

    @Test
    void onlyRecipientCanAcceptOrDecline() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        User c = user("Carol Other");
        sendOk(a, b, "REQUEST_SENT");
        String id = requestId(a, "outgoing", b);
        for (User who : new User[] {a, c}) {
            act("POST", who, "/requests/" + id + "/accept").andExpect(status().isNoContent());
            act("POST", who, "/requests/" + id + "/decline").andExpect(status().isNoContent());
        }
        act("POST", b, "/requests/" + UUID.randomUUID() + "/accept").andExpect(status().isNoContent());
        assertEquals(0, count("friendship"));
        assertEquals(1, count("friend_request"));
        assertEquals(0, count("friend_request where declined_at is not null"));
        assertEquals(1, overview(b).get("incoming").size());
    }

    @Test
    void acceptTwiceIsFine() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        String id = requestId(b, "incoming", a);
        act("POST", b, "/requests/" + id + "/accept").andExpect(status().isNoContent());
        act("POST", b, "/requests/" + id + "/accept").andExpect(status().isNoContent());
        assertEquals(1, count("friendship"));
        assertEquals(0, count("friend_request"));
    }

    @Test
    void acceptOfDeclinedRequestDoesNothing() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        String id = requestId(b, "incoming", a);
        act("POST", b, "/requests/" + id + "/decline").andExpect(status().isNoContent());
        act("POST", b, "/requests/" + id + "/accept").andExpect(status().isNoContent());
        assertEquals(0, count("friendship"));
        assertEquals(1, count("friend_request"));
    }

    @Test
    void acceptByAHiddenAccountDoesNothing() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        String id = requestId(b, "incoming", a);
        jdbc.update("update app_user set hidden_at = now() where id = ?", b.id());
        act("POST", b, "/requests/" + id + "/accept").andExpect(status().isNoContent());
        assertEquals(0, count("friendship"));
        assertEquals(1, count("friend_request"));
    }

    @Test
    void acceptFromBlockedSenderDoesNothing() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        String id = requestId(b, "incoming", a);
        block(b, a);
        act("POST", b, "/requests/" + id + "/accept").andExpect(status().isNoContent());
        assertEquals(0, count("friendship"));
    }

    @Test
    void askingBackAfterDecliningMakesFriends() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target", false);
        sendOk(b, a, "REQUEST_SENT");
        act("POST", a, "/requests/" + requestId(a, "incoming", b) + "/decline").andExpect(status().isNoContent());
        sendOk(a, b, "FRIEND");
        assertEquals(1, count("friendship"));
        assertEquals(0, count("friend_request"));
    }

    @Test
    void senderCancelsAndStrangersCannot() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        String id = requestId(a, "outgoing", b);
        act("DELETE", b, "/requests/" + id).andExpect(status().isNoContent());
        assertEquals(1, count("friend_request"));
        act("DELETE", a, "/requests/" + id).andExpect(status().isNoContent());
        assertEquals(0, count("friend_request"));
        act("DELETE", a, "/requests/" + UUID.randomUUID()).andExpect(status().isNoContent());
    }

    @Test
    void declinedOutgoingStaysListedUntilCancelled() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        act("POST", b, "/requests/" + requestId(b, "incoming", a) + "/decline").andExpect(status().isNoContent());
        String id = requestId(a, "outgoing", b);
        act("DELETE", a, "/requests/" + id).andExpect(status().isNoContent());
        assertEquals(0, overview(a).get("outgoing").size());
    }

    @Test
    void overviewHidesBlockedAndDeleted() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        User c = user("Carol Other");
        User d = user("Dave Gone");
        sendOk(b, a, "REQUEST_SENT");
        sendOk(c, a, "REQUEST_SENT");
        sendOk(a, d, "REQUEST_SENT");
        block(a, b);
        jdbc.update("update app_user set deleted_at = now() where id = ?", d.id());
        assertEquals(List.of(c.id().toString()), ids(overview(a).get("incoming"), true));
        assertEquals(0, overview(a).get("outgoing").size());
    }

    @Test
    void outgoingSurvivesBlockOrHidingButNotDeletion() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        User c = user("Carol Other");
        User d = user("Dave Gone");
        for (User t : new User[] {b, c, d}) {
            sendOk(a, t, "REQUEST_SENT");
            clock.advance(1); // distinct send times, so the list order (oldest first) is the order sent
        }
        block(b, a);
        jdbc.update("update app_user set hidden_at = now() where id = ?", c.id());
        jdbc.update("update app_user set deleted_at = now() where id = ?", d.id());
        JsonNode out = overview(a).get("outgoing");
        assertEquals(List.of(b.id().toString(), c.id().toString()), ids(out, true));
        out.forEach(r -> assertEquals("REQUEST_SENT", r.get("person").get("relation").asText()));
    }

    @Test
    void repeatRequestToSomeoneWhoBlockedMeStillSaysSent() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        block(b, a);
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(1, count("friend_request"));
    }

    @Test
    void friendsAreListedByName() throws Exception {
        User a = user("Alice Caller");
        User z = user("Zed Last");
        User m = user("Mia Middle");
        for (User o : new User[] {z, m}) {
            sendOk(a, o, "REQUEST_SENT");
            act("POST", o, "/requests/" + requestId(o, "incoming", a) + "/accept").andExpect(status().isNoContent());
        }
        assertEquals(List.of(m.id().toString(), z.id().toString()), ids(overview(a).get("friends"), false));
    }

    @Test
    void removeFriendIsSilentAndMutual() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        act("POST", b, "/requests/" + requestId(b, "incoming", a) + "/accept").andExpect(status().isNoContent());
        act("DELETE", a, "/" + b.id()).andExpect(status().isNoContent());
        assertEquals(0, overview(a).get("friends").size());
        assertEquals(0, overview(b).get("friends").size());
        assertEquals(0, overview(b).get("incoming").size());
        act("DELETE", a, "/" + b.id()).andExpect(status().isNoContent());
        act("DELETE", a, "/" + UUID.randomUUID()).andExpect(status().isNoContent());
    }

    @Test
    void removeThenRequestAgainWorks() throws Exception {
        User a = user("Alice Caller");
        User b = user("Bob Target");
        sendOk(a, b, "REQUEST_SENT");
        act("POST", b, "/requests/" + requestId(b, "incoming", a) + "/accept").andExpect(status().isNoContent());
        act("DELETE", b, "/" + a.id()).andExpect(status().isNoContent());
        sendOk(a, b, "REQUEST_SENT");
        assertEquals(1, overview(b).get("incoming").size());
        assertEquals(0, count("friendship"));
    }

    @Test
    void concurrentCrossRequestsMakeOneFriendship() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 20; round++) {
                TestData.wipe(jdbc);
                User a = user("Alice Caller");
                User b = user("Bob Target");
                CountDownLatch go = new CountDownLatch(1);
                Callable<Integer> ab = () -> {
                    go.await();
                    return send(a, b).andReturn().getResponse().getStatus();
                };
                Callable<Integer> ba = () -> {
                    go.await();
                    return send(b, a).andReturn().getResponse().getStatus();
                };
                Future<Integer> f1 = pool.submit(ab);
                Future<Integer> f2 = pool.submit(ba);
                go.countDown();
                assertEquals(200, f1.get());
                assertEquals(200, f2.get());
                assertEquals(1, count("friendship"), "round " + round);
                assertEquals(0, count("friend_request"), "round " + round);
            }
        } finally {
            pool.shutdownNow();
        }
    }
}
