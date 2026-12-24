package za.kaapspoor.server.social;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpMethod.DELETE;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.PATCH;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.HttpMethod.PUT;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.social.SocialFixtures.Hiker;

/** Comments: A owns the hike, B and D are A's friends, C is a stranger. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class})
@ActiveProfiles("test")
class CommentApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    SocialFixtures f;
    Hiker a;
    Hiker b;
    Hiker c;
    Hiker d;
    UUID hike;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        TestData.wipe(jdbc);
        f = new SocialFixtures(mvc, json, jdbc);
        a = f.hiker("Anna Owner");
        b = f.hiker("Ben Friend");
        c = f.hiker("Cara Stranger");
        d = f.hiker("Dan Friend");
        f.share.befriend(a.id(), b.id());
        f.share.befriend(a.id(), d.id());
        hike = f.share.hike(a.id(), "FRIENDS", null);
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
    }

    private JsonNode comments(Hiker who) throws Exception {
        return f.read(who, "/hikes/" + hike + "/comments");
    }

    private int edit(Hiker who, UUID id, String text) throws Exception {
        return f.status(who, PATCH, "/comments/" + id, Map.of("body", text));
    }

    private int delete(Hiker who, UUID id) throws Exception {
        return f.status(who, DELETE, "/comments/" + id, null);
    }

    private int rows() {
        return f.count("select count(*) from comment");
    }

    private void makePublic() {
        jdbc.update("update hike set visibility = 'PUBLIC' where id = ?", hike);
    }

    @Test
    void aFriendCommentsAndTheOwnerAnswers() throws Exception {
        f.say(b, hike, "Lovely day for it").andExpect(status().isCreated())
                .andExpect(jsonPath("$.mine").value(true)).andExpect(jsonPath("$.person.displayName").value("Ben Friend"));
        clock.advance(60);
        f.comment(a, hike, "It was");
        for (Hiker who : List.of(a, b, d)) {
            JsonNode list = comments(who);
            assertThat(list.findValuesAsText("body")).containsExactly("Lovely day for it", "It was");
            assertThat(list.get(0).get("mine").asBoolean()).isEqualTo(who == b);
            assertThat(list.get(0).get("canDelete").asBoolean()).isEqualTo(who == b || who == a);
            assertThat(list.get(1).get("mine").asBoolean()).isEqualTo(who == a);
            assertThat(list.get(1).get("canDelete").asBoolean()).isEqualTo(who == a);
            assertThat(list.get(0).get("edited").asBoolean()).isFalse();
        }
    }

    /** A comment made as a walk ends would say when it ended: others are given its day and nothing finer. */
    @Test
    void aCommentCarriesItsDayAndNoClockTime() throws Exception {
        UUID id = f.comment(a, hike, "Down at last");
        edit(a, id, "Down at last!");
        String raw = f.call(b, GET, "/hikes/" + hike + "/comments").andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(raw).get(0).get("date").asText())
                .isEqualTo(clock.instant().atZone(ZoneId.of("Africa/Johannesburg")).toLocalDate().toString());
        assertThat(raw).doesNotContainPattern("\\d{2}:\\d{2}").doesNotContain("createdAt").doesNotContain("editedAt");
        assertThat(id.version()).isEqualTo(4);
    }

    @Test
    void aStrangerOnAnEveryoneHikeGetsOneAnswerWhetherAnythingWasSaidOrNot() throws Exception {
        UUID quiet = f.share.hike(a.id(), "PUBLIC", null);
        f.comment(b, hike, "Said among friends");
        f.react(b, hike);
        makePublic();
        for (String path : List.of("/comments", "/reactions")) {
            String said = f.call(c, GET, "/hikes/" + hike + path).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.detail").value("Only friends can do that."))
                    .andReturn().getResponse().getContentAsString().replace(hike.toString(), "ID");
            String none = f.call(c, GET, "/hikes/" + quiet + path).andExpect(status().isForbidden())
                    .andReturn().getResponse().getContentAsString().replace(quiet.toString(), "ID");
            assertThat(said).isEqualTo(none);
        }
        f.say(c, hike, "Hello").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("Only friends can do that."));
        assertThat(rows()).isEqualTo(1);
        // The hike itself is open to them, and says nothing of it.
        String open = f.read(c, "/hikes/" + hike + "/shared").toString();
        assertThat(open).doesNotContain("Ben Friend").doesNotContainIgnoringCase("comment").doesNotContainIgnoringCase("react");
        assertThat(f.bodies(d, hike)).containsExactly("Said among friends");
    }

    @Test
    void aCommentAnAdminHidIsStillThereForItsAuthorMarkedAndNotToBeEdited() throws Exception {
        UUID id = f.comment(b, hike, "Something nasty");
        assertThat(comments(b).get(0).get("hidden").asBoolean()).isFalse();
        jdbc.update("update comment set hidden_at = now() where id = ?", id);
        assertThat(comments(b)).hasSize(1);
        assertThat(comments(b).get(0).get("hidden").asBoolean()).isTrue();
        assertThat(f.read(b, "/friends/hikes").get("hikes").get(0).get("commentCount").asInt()).isEqualTo(1);
        for (Hiker other : List.of(a, d)) {
            assertThat(comments(other)).isEmpty();
        }
        assertThat(f.read(d, "/friends/hikes").get("hikes").get(0).get("commentCount").asInt()).isZero();
        f.call(b, PATCH, "/comments/" + id, Map.of("body", "Something nice")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("This comment is hidden, so it can't be edited."));
        // The hike's owner is told what an unknown id is told.
        assertThat(delete(a, id)).isEqualTo(404);
        assertThat(edit(a, id, "x")).isEqualTo(404);
        assertThat(delete(b, id)).isEqualTo(204);
        assertThat(rows()).isZero();
    }

    /** Whoever may not see the hike gets one answer, the same as for a hike that never was. */
    @Test
    void notVisibleIs404InTheWordsOfAnUnknownHike() throws Exception {
        UUID comment = f.comment(d, hike, "Hello");
        f.share.block(a.id(), b.id());
        UUID unknown = UUID.randomUUID();
        record Call(HttpMethod method, String path, Object body) {}
        for (Call call : List.of(new Call(GET, "/reactions", null), new Call(PUT, "/reaction", null),
                new Call(DELETE, "/reaction", null), new Call(GET, "/comments", null),
                new Call(POST, "/comments", Map.of("body", "x")), new Call(POST, "/comments", Map.of("body", "")))) {
            String expected = null;
            for (UUID id : List.of(unknown, hike)) {
                for (Hiker who : List.of(b, c)) {
                    var res = f.call(who, call.method(), "/hikes/" + id + call.path(), call.body()).andReturn().getResponse();
                    assertThat(res.getStatus()).as("%s %s", call.method(), call.path()).isEqualTo(404);
                    String text = res.getContentAsString().replace(id.toString(), "ID");
                    if (expected == null) {
                        expected = text;
                    }
                    assertThat(text).isEqualTo(expected);
                }
            }
        }
        for (HttpMethod m : List.of(PATCH, DELETE)) {
            for (Hiker who : List.of(b, c)) {
                String real = f.call(who, m, "/comments/" + comment, Map.of("body", "x")).andExpect(status().isNotFound())
                        .andReturn().getResponse().getContentAsString().replace(comment.toString(), "ID");
                String none = f.call(who, m, "/comments/" + unknown, Map.of("body", "x")).andExpect(status().isNotFound())
                        .andReturn().getResponse().getContentAsString().replace(unknown.toString(), "ID");
                assertThat(real).isEqualTo(none).contains("We couldn't find that comment.");
            }
        }
    }

    @Test
    void anUnverifiedFriendIs403() throws Exception {
        UUID mine = f.comment(b, hike, "Hello");
        f.unverify(b);
        f.say(b, hike, "Again").andExpect(status().isForbidden());
        assertThat(f.status(b, GET, "/hikes/" + hike + "/comments", null)).isEqualTo(403);
        assertThat(edit(b, mine, "Again")).isEqualTo(403);
        assertThat(edit(b, UUID.randomUUID(), "Again")).isEqualTo(403);
        assertThat(rows()).isEqualTo(1);
    }

    @Test
    void emptyAndSpacesOnlyAre400() throws Exception {
        for (String blank : List.of("", "   ", "\n\t \n", "\u00a0\u2003", "\u200b\u202e", "\u200d", "\u3164")) {
            f.say(b, hike, blank).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Write something first."));
        }
        f.call(b, POST, "/hikes/" + hike + "/comments", Map.of()).andExpect(status().isBadRequest());
        assertThat(rows()).isZero();
    }

    @Test
    void aThousandEmojiAreAccepted() throws Exception {
        String text = "\ud83e\udd7e".repeat(1000);
        f.say(b, hike, text).andExpect(status().isCreated());
        assertThat(f.bodies(a, hike)).containsExactly(text);
    }

    @Test
    void aThousandAndOneCharactersAre400() throws Exception {
        f.say(b, hike, "x".repeat(1001)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A comment can be at most 1,000 characters."));
        f.say(b, hike, "  " + "x".repeat(1000) + "  ").andExpect(status().isCreated());
    }

    @Test
    void directionOverridesAreRemovedAndLineBreaksAndEmojiKept() throws Exception {
        // A family emoji needs its joiners, and Persian its non-joiner.
        String family = "\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67";
        f.comment(b, hike, " \u202egnp.exe\u0007\r\nnext line\n\n" + family + " \u0645\u06cc\u200c\u062e ");
        assertThat(f.bodies(a, hike)).containsExactly("gnp.exe\nnext line\n\n" + family + " \u0645\u06cc\u200c\u062e");
    }

    @Test
    void aScriptTagIsStoredAsText() throws Exception {
        f.comment(b, hike, "<script>alert(1)</script>");
        assertThat(f.bodies(a, hike)).containsExactly("<script>alert(1)</script>");
    }

    @Test
    void theAuthorEditsAndItSaysEdited() throws Exception {
        UUID id = f.comment(b, hike, "Lovly");
        JsonNode same = f.body(f.call(b, PATCH, "/comments/" + id, Map.of("body", " Lovly ")));
        assertThat(same.get("edited").asBoolean()).isFalse();
        JsonNode edited = f.body(f.call(b, PATCH, "/comments/" + id, Map.of("body", "Lovely")));
        assertThat(edited.get("edited").asBoolean()).isTrue();
        assertThat(comments(a).get(0).get("body").asText()).isEqualTo("Lovely");
        assertThat(comments(a).get(0).get("edited").asBoolean()).isTrue();
        assertThat(edit(b, id, " ")).isEqualTo(400);
        assertThat(edit(b, id, "x".repeat(1001))).isEqualTo(400);
        // Neither another friend nor the hike's owner can.
        assertThat(edit(d, id, "Changed")).isEqualTo(404);
        assertThat(edit(a, id, "Changed")).isEqualTo(404);
        assertThat(comments(a).get(0).get("body").asText()).isEqualTo("Lovely");
    }

    @Test
    void theAuthorAndTheOwnerDeleteAndNobodyElse() throws Exception {
        UUID one = f.comment(b, hike, "One");
        UUID two = f.comment(b, hike, "Two");
        assertThat(delete(d, one)).isEqualTo(404);
        assertThat(delete(b, one)).isEqualTo(204);
        assertThat(delete(b, one)).isEqualTo(404);
        assertThat(delete(a, two)).isEqualTo(204);
        assertThat(rows()).isZero();
    }

    @Test
    void afterTheFriendshipEndsTheCommentStaysAndTheyCanDeleteButNotAdd() throws Exception {
        UUID id = f.comment(b, hike, "Hello");
        jdbc.update("delete from friendship where ? in (user_a, user_b)", b.id());
        assertThat(f.say(b, hike, "More").andReturn().getResponse().getStatus()).isEqualTo(404);
        makePublic();
        assertThat(f.say(b, hike, "More").andReturn().getResponse().getStatus()).isEqualTo(403);
        assertThat(f.react(b, hike)).isEqualTo(403);
        assertThat(f.status(b, GET, "/hikes/" + hike + "/comments", null)).isEqualTo(403);
        assertThat(edit(b, id, "Changed")).isEqualTo(403);
        assertThat(comments(a).get(0).get("person").get("displayName").asText()).isEqualTo("Ben Friend");
        assertThat(delete(b, id)).isEqualTo(204);
        assertThat(rows()).isZero();
    }

    @Test
    void afterTheHikeGoesToJustMeEveryCallIs404ForOthers() throws Exception {
        UUID id = f.comment(b, hike, "Hello");
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        assertThat(f.status(b, GET, "/hikes/" + hike + "/comments", null)).isEqualTo(404);
        assertThat(f.say(b, hike, "More").andReturn().getResponse().getStatus()).isEqualTo(404);
        assertThat(edit(b, id, "Changed")).isEqualTo(404);
        assertThat(f.bodies(a, hike)).containsExactly("Hello");
        assertThat(delete(b, id)).isEqualTo(204);
    }

    @Test
    void commentsOfPeopleBlockedWithTheReaderOrHiddenAreLeftOut() throws Exception {
        f.comment(b, hike, "From B");
        clock.advance(1);
        f.comment(d, hike, "From D");
        f.share.block(d.id(), b.id());
        assertThat(f.bodies(b, hike)).containsExactly("From B");
        assertThat(f.bodies(d, hike)).containsExactly("From D");
        assertThat(f.bodies(a, hike)).containsExactly("From B", "From D");
        jdbc.update("update app_user set hidden_at = now() where id = ?", b.id());
        assertThat(f.bodies(a, hike)).containsExactly("From D");
    }

    @Test
    void aHikeIReportedIsClosedToMeHereToo() throws Exception {
        f.comment(d, hike, "Hello");
        jdbc.update("insert into content_report (id, reporter_id, target_type, target_id, target_user_id, reason, created_at)"
                + " values (?, ?, 'HIKE', ?, ?, 'SPAM', now())", UUID.randomUUID(), b.id(), hike, a.id());
        assertThat(f.status(b, GET, "/hikes/" + hike + "/comments", null)).isEqualTo(404);
        assertThat(f.react(b, hike)).isEqualTo(404);
    }

    @Test
    void theTwoHundredAndFirstIs409EvenWhenTwoArriveTogether() throws Exception {
        for (int i = 0; i < 199; i++) {
            jdbc.update("insert into comment (id, user_id, target_type, target_id, target_user_id, body, created_at)"
                    + " values (?, ?, 'HIKE', ?, ?, 'x', now())", UUID.randomUUID(), b.id(), hike, a.id());
        }
        ExecutorService pool = Executors.newFixedThreadPool(2);
        List<Callable<Integer>> both = List.of(
                () -> f.say(b, hike, "one").andReturn().getResponse().getStatus(),
                () -> f.say(d, hike, "two").andReturn().getResponse().getStatus());
        List<Integer> answers = new java.util.ArrayList<>();
        for (Future<Integer> answer : pool.invokeAll(both)) {
            answers.add(answer.get());
        }
        pool.shutdown();
        assertThat(answers).containsExactlyInAnyOrder(201, 409);
        f.say(b, hike, "more").andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("This hike has as many comments as it can hold."));
        assertThat(comments(a)).hasSize(200);
    }

    @Test
    void signedOutIs401() throws Exception {
        assertThat(f.status(null, GET, "/hikes/" + hike + "/comments", null)).isEqualTo(401);
        assertThat(f.status(null, POST, "/hikes/" + hike + "/comments", Map.of("body", "x"))).isEqualTo(401);
        assertThat(f.status(null, DELETE, "/comments/" + UUID.randomUUID(), null)).isEqualTo(401);
    }
}
