package za.kaapspoor.server.social;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpMethod.DELETE;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.HttpMethod.PUT;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.social.SocialFixtures.Hiker;

/** What is new on your own hikes since you last looked, and your own words in one place. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class})
@ActiveProfiles("test")
class ActivityApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    SocialFixtures f;
    Hiker a;
    Hiker b;
    Hiker d;
    UUID hike;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        TestData.wipe(jdbc);
        f = new SocialFixtures(mvc, json, jdbc);
        a = f.hiker("Anna Owner");
        b = f.hiker("Ben Friend");
        d = f.hiker("Dan Friend");
        f.share.befriend(a.id(), b.id());
        f.share.befriend(a.id(), d.id());
        hike = f.share.hike(a.id(), "FRIENDS", null);
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
    }

    private JsonNode news() throws Exception {
        return f.read(a, "/activity");
    }

    private int seen(Hiker who, UUID id) throws Exception {
        int answer = f.status(who, POST, "/hikes/" + id + "/activity/seen", null);
        clock.advance(1);
        return answer;
    }

    @Test
    void aFriendsCommentAndWellDoneShowAsNewsWithNoClockTime() throws Exception {
        f.comment(b, hike, "One");
        clock.advance(1);
        f.comment(b, hike, "Two");
        clock.advance(1);
        f.react(d, hike);
        String raw = f.call(a, GET, "/activity").andReturn().getResponse().getContentAsString();
        JsonNode n = json.readTree(raw);
        assertThat(n).hasSize(1);
        assertThat(n.get(0).get("hikeId").asText()).isEqualTo(hike.toString());
        assertThat(n.get(0).get("title").asText()).isEqualTo("Tokai loop");
        assertThat(n.get(0).get("newComments").asInt()).isEqualTo(2);
        assertThat(n.get(0).get("newReactions").asInt()).isEqualTo(1);
        assertThat(n.get(0).get("people")).extracting(p -> p.get("displayName").asText()).containsExactly("Dan Friend", "Ben Friend");
        assertThat(raw).doesNotContainPattern("\\d{2}:\\d{2}");
        // Nobody else hears of it.
        assertThat(f.read(b, "/activity")).isEmpty();
    }

    @Test
    void atMostThreeNamesAndTheNewestHikeFirst() throws Exception {
        UUID second = f.share.hike(a.id(), "FRIENDS", null);
        for (int i = 0; i < 4; i++) {
            Hiker h = f.hiker("Friend " + i);
            f.share.befriend(a.id(), h.id());
            f.react(h, hike);
            clock.advance(1);
        }
        f.react(b, second);
        JsonNode n = news();
        assertThat(n.get(0).get("hikeId").asText()).isEqualTo(second.toString());
        assertThat(n.get(1).get("newReactions").asInt()).isEqualTo(4);
        assertThat(n.get(1).get("people")).extracting(p -> p.get("displayName").asText()).containsExactly("Friend 3", "Friend 2", "Friend 1");
    }

    @Test
    void myOwnAnswerIsNotNews() throws Exception {
        f.comment(a, hike, "Thanks for walking with me");
        assertThat(news()).isEmpty();
    }

    @Test
    void seenClearsItAndALaterCommentBringsItBack() throws Exception {
        f.comment(b, hike, "One");
        clock.advance(1);
        assertThat(seen(a, hike)).isEqualTo(204);
        assertThat(news()).isEmpty();
        f.comment(d, hike, "Two");
        assertThat(news().get(0).get("newComments").asInt()).isEqualTo(1);
        assertThat(news().get(0).get("people")).extracting(p -> p.get("displayName").asText()).containsExactly("Dan Friend");
    }

    @Test
    void aReactionTakenBackIsNoLongerNews() throws Exception {
        f.react(b, hike);
        assertThat(news()).hasSize(1);
        f.status(b, DELETE, "/hikes/" + hike + "/reaction", null);
        assertThat(news()).isEmpty();
    }

    @Test
    void aBlockedOrHiddenPersonsCommentAndAHiddenOneAreNotNews() throws Exception {
        UUID id = f.comment(b, hike, "One");
        jdbc.update("update comment set hidden_at = now() where id = ?", id);
        assertThat(news()).isEmpty();
        jdbc.update("update comment set hidden_at = null where id = ?", id);
        assertThat(news()).hasSize(1);
        jdbc.update("update app_user set hidden_at = now() where id = ?", b.id());
        assertThat(news()).isEmpty();
        jdbc.update("update app_user set hidden_at = null where id = ?", b.id());
        f.status(a, PUT, "/blocks/" + b.id(), null);
        assertThat(news()).isEmpty();
    }

    @Test
    void aDeletedHikeIsNotListed() throws Exception {
        f.comment(b, hike, "One");
        jdbc.update("update hike set deleted_at = now() where id = ?", hike);
        assertThat(news()).isEmpty();
        assertThat(seen(a, hike)).isEqualTo(404);
    }

    @Test
    void someoneElseCannotMarkMyHikeSeen() throws Exception {
        f.comment(b, hike, "One");
        UUID none = UUID.randomUUID();
        String real = f.call(b, POST, "/hikes/" + hike + "/activity/seen").andReturn().getResponse().getContentAsString();
        String unknown = f.call(b, POST, "/hikes/" + none + "/activity/seen").andReturn().getResponse().getContentAsString();
        assertThat(real.replace(hike.toString(), "ID")).isEqualTo(unknown.replace(none.toString(), "ID")).contains("404");
        assertThat(news()).hasSize(1);
    }

    @Test
    void signedOutIs401AndUnverifiedIs403() throws Exception {
        assertThat(f.status(null, GET, "/activity", null)).isEqualTo(401);
        assertThat(f.status(null, GET, "/me/reactions-and-comments", null)).isEqualTo(401);
        f.unverify(a);
        assertThat(f.status(a, GET, "/activity", null)).isEqualTo(403);
    }

    private JsonNode onMine() throws Exception {
        return f.read(a, "/activity/hikes");
    }

    private static List<String> names(JsonNode hike) {
        List<String> out = new ArrayList<>();
        hike.get("people").forEach(p -> out.add(p.get("displayName").asText()));
        return out;
    }

    @Test
    void whatWasSaidIsStillListedOnceSeenAndSaysWhatIsNew() throws Exception {
        f.react(b, hike);
        clock.advance(1);
        f.comment(b, hike, "One");
        clock.advance(1);
        JsonNode n = onMine();
        assertThat(n).hasSize(1);
        assertThat(n.get(0).get("hikeId").asText()).isEqualTo(hike.toString());
        assertThat(n.get(0).get("title").asText()).isEqualTo("Tokai loop");
        assertThat(n.get(0).get("shared").asBoolean()).isTrue();
        assertThat(n.get(0).get("newReactions").asInt()).isEqualTo(1);
        assertThat(n.get(0).get("newComments").asInt()).isEqualTo(1);

        seen(a, hike);
        n = onMine();
        assertThat(n).hasSize(1);
        assertThat(n.get(0).get("newReactions").asInt()).isZero();
        assertThat(n.get(0).get("newComments").asInt()).isZero();
        assertThat(n.get(0).get("reactionCount").asInt()).isEqualTo(1);
        assertThat(n.get(0).get("commentCount").asInt()).isEqualTo(1);
        assertThat(names(n.get(0))).containsExactly("Ben Friend");

        // My own answer counts, as it does on the hike, and is not new. Those who said what is new are named, and no one else.
        f.comment(a, hike, "Thanks");
        assertThat(onMine().get(0).get("commentCount").asInt()).isEqualTo(2);
        assertThat(onMine().get(0).get("newComments").asInt()).isZero();
        clock.advance(1);
        f.comment(d, hike, "Two");
        n = onMine();
        assertThat(n.get(0).get("newComments").asInt()).isEqualTo(1);
        assertThat(n.get(0).get("commentCount").asInt()).isEqualTo(3);
        assertThat(names(n.get(0))).containsExactly("Dan Friend");
    }

    @Test
    void theHikeOthersSpokeOnLastIsFirstAndOneOnlyISpokeOnIsLastWithNobodyNamed() throws Exception {
        UUID second = f.share.hike(a.id(), "FRIENDS", null);
        UUID third = f.share.hike(a.id(), "FRIENDS", null);
        f.react(b, hike);
        clock.advance(1);
        f.react(b, second);
        clock.advance(1);
        f.comment(a, third, "Mine");
        JsonNode n = onMine();
        assertThat(n).extracting(h -> h.get("hikeId").asText())
                .containsExactly(second.toString(), hike.toString(), third.toString());
        assertThat(n.get(2).get("people")).isEmpty();
        assertThat(n.get(2).get("commentCount").asInt()).isEqualTo(1);
    }

    @Test
    void whatIsTakenBackBlockedOrHiddenLeavesTheListAndAJustMeHikeSaysSo() throws Exception {
        f.react(b, hike);
        UUID id = f.comment(d, hike, "One");
        jdbc.update("update comment set hidden_at = now() where id = ?", id);
        assertThat(onMine().get(0).get("commentCount").asInt()).isZero();
        assertThat(names(onMine().get(0))).containsExactly("Ben Friend");
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        assertThat(onMine().get(0).get("shared").asBoolean()).isFalse();
        jdbc.update("update hike set visibility = 'FRIENDS', hidden_at = now() where id = ?", hike);
        assertThat(onMine().get(0).get("shared").asBoolean()).isFalse();
        f.status(a, PUT, "/blocks/" + b.id(), null);
        assertThat(onMine()).isEmpty();
    }

    @Test
    void onlyTheOwnerIsToldAndWithoutATime() throws Exception {
        f.comment(b, hike, "One");
        assertThat(f.read(b, "/activity/hikes")).isEmpty();
        assertThat(f.call(a, GET, "/activity/hikes").andReturn().getResponse().getContentAsString())
                .doesNotContainPattern("\\d{2}:\\d{2}").doesNotContainPattern("\\d{4}-\\d{2}-\\d{2}");
        assertThat(f.status(null, GET, "/activity/hikes", null)).isEqualTo(401);
        jdbc.update("update hike set deleted_at = now() where id = ?", hike);
        assertThat(onMine()).isEmpty();
        f.unverify(a);
        assertThat(f.status(a, GET, "/activity/hikes", null)).isEqualTo(403);
    }

    /** For the export: everything the caller has said, with their own times, and nothing of a hike they can't see. */
    @Test
    void myOwnWordsAreListedForMyExport() throws Exception {
        f.comment(b, hike, "Lovely day");
        f.comment(d, hike, "Someone else's");
        f.react(b, hike);
        JsonNode mine = f.read(b, "/me/reactions-and-comments");
        assertThat(mine.get("comments")).hasSize(1);
        JsonNode comment = mine.get("comments").get(0);
        assertThat(comment.get("body").asText()).isEqualTo("Lovely day");
        assertThat(comment.get("hikeId").asText()).isEqualTo(hike.toString());
        assertThat(comment.get("hikeTitle").asText()).isEqualTo("Tokai loop");
        assertThat(comment.get("hikeBy").asText()).isEqualTo("Anna Owner");
        assertThat(comment.get("writtenAt").asText()).startsWith(clock.instant().toString().substring(0, 16));
        assertThat(comment.get("editedAt").isNull()).isTrue();
        assertThat(mine.get("reactions")).hasSize(1);
        assertThat(mine.get("reactions").get(0).get("kind").asText()).isEqualTo("WELL_DONE");

        jdbc.update("update hike set visibility = 'PRIVATE', title = 'SECRET' where id = ?", hike);
        String raw = f.call(b, GET, "/me/reactions-and-comments").andReturn().getResponse().getContentAsString();
        assertThat(raw).contains("Lovely day").doesNotContain("SECRET").doesNotContain("Anna");
    }
}
