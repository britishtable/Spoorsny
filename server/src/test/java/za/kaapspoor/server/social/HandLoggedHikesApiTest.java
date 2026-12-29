package za.kaapspoor.server.social;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.HttpMethod.PUT;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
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
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.hike.ShareFixtures;
import za.kaapspoor.server.social.SocialFixtures.Hiker;

/** Hikes logged by hand, with no times: everywhere a friend, a stranger and their owner meet one. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class HandLoggedHikesApiTest {

    private static final LocalDate TODAY = LocalDate.now(ZoneId.of("Africa/Johannesburg"));
    private static final LocalDate DAY = TODAY.minusDays(4);

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    SocialFixtures f;
    Hiker anna;
    Hiker ben;
    Hiker cara;
    UUID hike;

    @BeforeEach
    void setUp() throws Exception {
        TestData.wipe(jdbc);
        f = new SocialFixtures(mvc, json, jdbc);
        anna = f.hiker("Anna Owner");
        ben = f.hiker("Ben Friend");
        cara = f.hiker("Cara Stranger");
        f.share.befriend(anna.id(), ben.id());
        hike = f.share.byHand(anna.id(), "FRIENDS", DAY, true);
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
    }

    private static List<String> ids(JsonNode page) {
        List<String> out = new ArrayList<>();
        page.get("hikes").forEach(h -> out.add(h.get("id").asText()));
        return out;
    }

    private List<String> friendsHikes(Hiker who) throws Exception {
        return ids(f.read(who, "/friends/hikes"));
    }

    private List<String> onProfile(Hiker who) throws Exception {
        List<String> listed = ids(f.read(who, "/people/" + anna.id() + "/hikes"));
        assertThat(f.read(who, "/people/" + anna.id() + "/profile").get("stats").get("hikes").asInt()).isEqualTo(listed.size());
        return listed;
    }

    private int opens(Hiker who, UUID id) throws Exception {
        return f.status(who, GET, "/hikes/" + id + "/shared", null);
    }

    /** Nothing anywhere lets this reader find, open or speak on the hike. */
    private void unseenBy(Hiker who, UUID id, String why) throws Exception {
        assertThat(friendsHikes(who)).as(why).doesNotContain(id.toString());
        assertThat(opens(who, id)).as(why).isEqualTo(404);
        assertThat(f.react(who, id)).as(why).isEqualTo(404);
        assertThat(f.say(who, id, "Hello").andReturn().getResponse().getStatus()).as(why).isEqualTo(404);
        assertThat(f.status(who, GET, "/hikes/" + id + "/comments", null)).as(why).isEqualTo(404);
    }

    @Test
    void aFriendIsShownItInTheListOnTheProfileAndOpenedAndIsToldItWasLoggedByHand() throws Exception {
        assertThat(friendsHikes(ben)).containsExactly(hike.toString());
        assertThat(onProfile(ben)).containsExactly(hike.toString());
        JsonNode row = f.read(ben, "/friends/hikes").get("hikes").get(0);
        JsonNode one = f.read(ben, "/hikes/" + hike + "/shared");
        for (JsonNode h : new JsonNode[] {row, one}) {
            assertThat(h.get("loggedByHand").asBoolean()).isTrue();
            assertThat(h.get("date").asText()).isEqualTo(DAY.toString());
            assertThat(h.get("distanceM").isNull()).isTrue();
            assertThat(h.get("durationS").isNull()).isTrue();
        }
        assertThat(one.get("line").isNull()).isTrue();
        assertThat(one.get("endsHidden").asBoolean()).isFalse();
        assertThat(one.toString()).doesNotContain("My own note").doesNotContain("shareConfirmed");

        UUID recorded = f.share.hike(anna.id(), "FRIENDS", null);
        assertThat(f.read(ben, "/hikes/" + recorded + "/shared").get("loggedByHand").asBoolean()).isFalse();
    }

    @Test
    void whatIsSaidOnItIsNewsToItsOwnerAndTheirAnswerIsNewsToTheFriend() throws Exception {
        assertThat(f.react(ben, hike)).isEqualTo(204);
        f.comment(ben, hike, "Still muddy?");
        JsonNode news = f.read(anna, "/activity/hikes");
        assertThat(news).hasSize(1);
        assertThat(news.get(0).get("newReactions").asInt()).isEqualTo(1);
        assertThat(news.get(0).get("newComments").asInt()).isEqualTo(1);
        assertThat(news.get(0).get("shared").asBoolean()).isTrue();
        assertThat(f.status(anna, POST, "/hikes/" + hike + "/activity/seen", null)).isEqualTo(204);
        f.comment(anna, hike, "Very");
        JsonNode answers = f.read(ben, "/activity/friends").get("answers");
        assertThat(answers).hasSize(1);
        assertThat(answers.get(0).get("newPeople").asInt()).isEqualTo(1);
        JsonNode row = f.read(ben, "/friends/hikes").get("hikes").get(0);
        assertThat(row.get("reactionCount").asInt()).isEqualTo(1);
        assertThat(row.get("commentCount").asInt()).isEqualTo(2);
    }

    @Test
    void oneLoggedBeforeIsUnseenUntilItsOwnerConfirmsWhateverItIsSharedAs() throws Exception {
        for (String v : new String[] {"FRIENDS", "PUBLIC"}) {
            UUID old = f.share.byHand(anna.id(), v, DAY, false);
            unseenBy(ben, old, v);
            unseenBy(cara, old, v);
            assertThat(onProfile(ben)).containsExactly(hike.toString());
            assertThat(onProfile(cara)).isEmpty();
            // Its owner has it on their own profile, and asking for what friends get is told that they get nothing.
            assertThat(onProfile(anna)).contains(old.toString());
            assertThat(f.status(anna, GET, "/hikes/" + old + "/shared?asFriends=true", null)).isEqualTo(404);
        }
    }

    @Test
    void confirmingIsTheHikersOwnWriteOfTheHike() throws Exception {
        UUID id = UUID.randomUUID();
        Map<String, Object> body = new HashMap<>(Map.of("title", "Echo Valley", "notes", "", "visibility", "FRIENDS",
                "hideEnds", true, "date", DAY.toString(), "updatedAt", Instant.now().minusSeconds(60).toString(), "deleted", false));
        assertThat(f.status(anna, PUT, "/hikes/" + id, body)).isEqualTo(200);
        unseenBy(ben, id, "from an app that says friends don't see it");
        body.put("shareConfirmed", true);
        body.put("updatedAt", Instant.now().minusSeconds(30).toString());
        assertThat(f.status(anna, PUT, "/hikes/" + id, body)).isEqualTo(200);
        assertThat(opens(ben, id)).isEqualTo(200);
        assertThat(friendsHikes(ben)).contains(id.toString());
    }

    @Test
    void oneForADayToComeIsUnseenAndNotCountedUntilThatDay() throws Exception {
        UUID id = f.share.byHand(anna.id(), "PUBLIC", TODAY.plusDays(1), true);
        unseenBy(ben, id, "tomorrow");
        assertThat(onProfile(anna)).containsExactly(hike.toString());
        jdbc.update("update hike set hiked_on = ? where id = ?", TODAY, id);
        assertThat(opens(ben, id)).isEqualTo(200);
        assertThat(onProfile(anna)).containsExactly(id.toString(), hike.toString());
    }

    @Test
    void thoseWithNoDayComeLastAndPagingNeitherRepeatsNorSkips() throws Exception {
        List<String> undated = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            undated.add(f.share.byHand(anna.id(), "FRIENDS", null, true).toString());
        }
        String recorded = f.share.hike(anna.id(), "FRIENDS", null).toString();
        for (String path : new String[] {"/friends/hikes", "/people/" + anna.id() + "/hikes"}) {
            List<String> all = new ArrayList<>();
            String next = "";
            do {
                JsonNode page = f.read(ben, path + "?limit=1&before=" + next);
                all.addAll(ids(page));
                next = page.get("next").isNull() ? null : page.get("next").asText();
            } while (next != null);
            assertThat(all).hasSize(5).startsWith(recorded, hike.toString());
            assertThat(all.subList(2, 5)).containsExactlyInAnyOrderElementsOf(undated);
        }
        assertThat(f.read(ben, "/hikes/" + undated.get(0) + "/shared").get("date").isNull()).isTrue();
    }

    @Test
    void aBlockEitherWayOrTheEndOfTheFriendshipTakesItAwayAndItsNews() throws Exception {
        f.comment(ben, hike, "Muddy?");
        f.comment(anna, hike, "Very");
        assertThat(f.read(ben, "/activity/friends").get("answers")).hasSize(1);
        for (Hiker blocker : new Hiker[] {anna, ben}) {
            f.share.block(blocker.id(), blocker == anna ? ben.id() : anna.id());
            unseenBy(ben, hike, "blocked");
            assertThat(f.read(ben, "/activity/friends").get("answers")).isEmpty();
            jdbc.update("delete from user_block");
        }
        jdbc.update("delete from friendship");
        unseenBy(ben, hike, "no longer friends");
        assertThat(f.read(ben, "/activity/friends").get("answers")).isEmpty();
    }

    @Test
    void hiddenByAnAdminOrMadeJustMeItIsItsOwnersAlone() throws Exception {
        for (String change : new String[] {"hidden_at = now()", "visibility = 'PRIVATE'", "deleted_at = now()"}) {
            jdbc.update("update hike set " + change + " where id = ?", hike);
            unseenBy(ben, hike, change);
            jdbc.update("update hike set hidden_at = null, visibility = 'FRIENDS', deleted_at = null where id = ?", hike);
        }
        jdbc.update("update app_user set hidden_at = now() where id = ?", anna.id());
        unseenBy(ben, hike, "its owner is hidden");
    }

    @Test
    void everyoneIsSignedInMembersWithAConfirmedAddressAndOnlyFriendsSpeak() throws Exception {
        UUID open = f.share.byHand(anna.id(), "PUBLIC", DAY, true);
        f.comment(ben, open, "Muddy?");
        assertThat(opens(cara, open)).isEqualTo(200);
        assertThat(onProfile(cara)).containsExactly(open.toString());
        assertThat(friendsHikes(cara)).isEmpty();
        assertThat(f.react(cara, open)).isEqualTo(403);
        assertThat(f.say(cara, open, "Hi").andReturn().getResponse().getStatus()).isEqualTo(403);
        assertThat(f.status(cara, GET, "/hikes/" + open + "/comments", null)).isEqualTo(403);
        assertThat(f.read(cara, "/people/" + anna.id() + "/hikes").get("hikes").get(0).get("commentCount").asInt()).isZero();
        assertThat(opens(null, open)).isEqualTo(401);
        f.unverify(cara);
        assertThat(opens(cara, open)).isEqualTo(403);
    }

    @Test
    void itGoesWithItsOwnersAccountEvenWhenTheirReviewStays() throws Exception {
        UUID open = f.share.byHand(anna.id(), "PUBLIC", DAY, true);
        jdbc.update("update hike set review_enjoyment = 4 where id in (?, ?)", hike, open);
        f.comment(ben, hike, "Muddy?");
        f.comment(anna, hike, "Very");
        assertThat(f.status(anna, POST, "/me/deletion", Map.of("removeContributions", false, "password", "correct-horse"))).isEqualTo(204);
        assertThat(f.count("select count(*) from hike where id in (?, ?)", hike, open)).isEqualTo(2);
        unseenBy(ben, hike, "deleted account");
        unseenBy(ben, open, "deleted account");
        assertThat(f.read(ben, "/activity/friends").get("answers")).isEmpty();
    }

    @Test
    void oneOnATrackWithNoTimesHasItsEndsLeftOff() throws Exception {
        List<double[]> run = ShareFixtures.run(0, 0, 4000, 0, 50);
        UUID track = f.share.track(anna.id(), ShareFixtures.wkt(run));
        jdbc.update("update hike set track_id = ?, hide_ends = true where id = ?", track, hike);
        JsonNode one = f.read(ben, "/hikes/" + hike + "/shared");
        assertThat(one.get("endsHidden").asBoolean()).isTrue();
        double[][][] line = json.treeToValue(one.get("line"), double[][][].class);
        assertThat(f.share.metresFrom(line, run.get(0))).isGreaterThanOrEqualTo(300);
        assertThat(f.share.metresFrom(line, run.get(run.size() - 1))).isGreaterThanOrEqualTo(300);
    }

    @Test
    void whatWasSaidStaysWithItsOwnerWhileItIsNotShared() throws Exception {
        f.comment(ben, hike, "Muddy?");
        jdbc.update("update hike set share_confirmed = false where id = ?", hike);
        JsonNode mine = f.read(anna, "/activity/hikes");
        assertThat(mine).hasSize(1);
        assertThat(mine.get(0).get("shared").asBoolean()).isFalse();
        assertThat(f.bodies(anna, hike)).containsExactly("Muddy?");
    }
}
