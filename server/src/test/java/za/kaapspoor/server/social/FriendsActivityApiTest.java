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
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.social.SocialFixtures.Hiker;

/**
 * What a hiker is told beyond their own hikes: that somebody commented after them on a friend's hike, and that a
 * friend request of theirs was accepted. Anna owns the hike; Ben and Dan are her friends, and not each other's.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class})
@ActiveProfiles("test")
class FriendsActivityApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    SocialFixtures f;
    Hiker anna;
    Hiker ben;
    Hiker dan;
    UUID hike;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        TestData.wipe(jdbc);
        f = new SocialFixtures(mvc, json, jdbc);
        anna = f.hiker("Anna Owner");
        ben = f.hiker("Ben Friend");
        dan = f.hiker("Dan Friend");
        f.share.befriend(anna.id(), ben.id());
        f.share.befriend(anna.id(), dan.id());
        hike = f.share.hike(anna.id(), "FRIENDS", null);
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
    }

    private JsonNode answers(Hiker who) throws Exception {
        return f.read(who, "/activity/friends").get("answers");
    }

    private JsonNode accepted(Hiker who) throws Exception {
        return f.read(who, "/activity/friends").get("accepted");
    }

    private String raw(Hiker who) throws Exception {
        return f.call(who, GET, "/activity/friends").andReturn().getResponse().getContentAsString();
    }

    private UUID say(Hiker who, String text) throws Exception {
        clock.advance(1);
        return f.comment(who, hike, text);
    }

    private int look(Hiker who, UUID id) throws Exception {
        clock.advance(1);
        return f.status(who, POST, "/hikes/" + id + "/activity/seen", null);
    }

    private static List<String> names(JsonNode item) {
        List<String> out = new ArrayList<>();
        item.get("people").forEach(p -> out.add(p.get("displayName").asText()));
        return out;
    }

    // ---- Somebody commented after me ----

    @Test
    void theOwnersAnswerAndAnotherFriendsAreOneItemForTheHike() throws Exception {
        say(ben, "Windy?");
        assertThat(answers(ben)).isEmpty();
        say(anna, "Very");
        say(anna, "And cold");
        say(dan, "Brave");
        JsonNode n = answers(ben);
        assertThat(n).hasSize(1);
        assertThat(n.get(0).get("hikeId").asText()).isEqualTo(hike.toString());
        assertThat(n.get(0).get("title").asText()).isEqualTo("Tokai loop");
        assertThat(n.get(0).get("owner").get("displayName").asText()).isEqualTo("Anna Owner");
        assertThat(n.get(0).get("newPeople").asInt()).isEqualTo(2);
        assertThat(n.get(0).get("commentCount").asInt()).isEqualTo(3);
        assertThat(names(n.get(0))).containsExactly("Dan Friend", "Anna Owner");
        // It is not on Ben's own hikes, and Anna, whose hike it is, is told there and not here.
        assertThat(f.read(ben, "/activity/hikes")).isEmpty();
        assertThat(answers(anna)).isEmpty();
        assertThat(answers(dan)).isEmpty();
    }

    @Test
    void whatWasThereBeforeIWroteIsNotAnAnswerAndNeitherIsAWellDone() throws Exception {
        say(dan, "First");
        say(ben, "Second");
        f.react(dan, hike);
        assertThat(answers(ben)).isEmpty();
        assertThat(answers(dan)).hasSize(1);
    }

    @Test
    void lookingMakesItSeenItStaysListedAndALaterCommentIsNewAgain() throws Exception {
        say(ben, "Windy?");
        say(anna, "Very");
        assertThat(look(ben, hike)).isEqualTo(204);
        JsonNode n = answers(ben);
        assertThat(n).hasSize(1);
        assertThat(n.get(0).get("newPeople").asInt()).isZero();
        assertThat(n.get(0).get("commentCount").asInt()).isEqualTo(1);
        assertThat(names(n.get(0))).containsExactly("Anna Owner");
        say(dan, "Brave");
        assertThat(answers(ben).get(0).get("newPeople").asInt()).isEqualTo(1);
        assertThat(names(answers(ben).get(0))).containsExactly("Dan Friend");
    }

    @Test
    void anAnswerThatCameWhileIWroteAgainIsStillNew() throws Exception {
        say(ben, "Windy?");
        assertThat(look(ben, hike)).isEqualTo(204);
        say(anna, "Very");
        say(ben, "Still there?");
        assertThat(answers(ben).get(0).get("newPeople").asInt()).isEqualTo(1);
    }

    @Test
    void takingMyOwnCommentBackStopsIt() throws Exception {
        UUID mine = say(ben, "Windy?");
        say(anna, "Very");
        assertThat(answers(ben)).hasSize(1);
        f.status(ben, DELETE, "/comments/" + mine, null);
        assertThat(answers(ben)).isEmpty();
    }

    @Test
    void onlyWhoCommentedCanMarkItAndTheOwnersNewsIsLeftAlone() throws Exception {
        say(ben, "Windy?");
        assertThat(look(dan, hike)).isEqualTo(404);
        assertThat(look(ben, hike)).isEqualTo(204);
        assertThat(f.read(anna, "/activity/hikes").get(0).get("newComments").asInt()).isEqualTo(1);
        // Once they may not open it, the answer is an unknown hike's, though their comment is still there.
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        String closed = f.call(ben, POST, "/hikes/" + hike + "/activity/seen").andReturn().getResponse().getContentAsString();
        UUID none = UUID.randomUUID();
        String unknown = f.call(ben, POST, "/hikes/" + none + "/activity/seen").andReturn().getResponse().getContentAsString();
        assertThat(closed.replace(hike.toString(), "ID")).isEqualTo(unknown.replace(none.toString(), "ID")).contains("404");
    }

    @Test
    void notOnceTheHikesOwnerAndIAreNoLongerFriendsEvenOnAnEveryoneHike() throws Exception {
        jdbc.update("update hike set visibility = 'PUBLIC' where id = ?", hike);
        say(ben, "Windy?");
        say(anna, "Very");
        assertThat(answers(ben)).hasSize(1);
        f.status(anna, DELETE, "/friends/" + ben.id(), null);
        assertThat(f.read(ben, "/hikes/" + hike + "/shared").get("id").asText()).isEqualTo(hike.toString());
        assertThat(answers(ben)).isEmpty();
        assertThat(look(ben, hike)).isEqualTo(404);
    }

    @Test
    void notWhileTheHikeIsNotSharedWithMeIsHiddenDeletedOrReportedByMe() throws Exception {
        say(ben, "Windy?");
        say(anna, "Very");
        for (String change : List.of("visibility = 'PRIVATE'", "hidden_at = now()", "deleted_at = now()", "finished_at = null")) {
            jdbc.update("update hike set " + change + " where id = ?", hike);
            assertThat(answers(ben)).as(change).isEmpty();
            jdbc.update("update hike set visibility = 'FRIENDS', hidden_at = null, deleted_at = null, finished_at = now() where id = ?", hike);
            assertThat(answers(ben)).hasSize(1);
        }
        assertThat(f.status(ben, POST, "/content-reports",
                Map.of("targetType", "HIKE", "targetId", hike, "reason", "SPAM", "note", ""))).isEqualTo(204);
        assertThat(answers(ben)).isEmpty();
    }

    @Test
    void aBlockBetweenMeAndAnotherFriendTakesThemOutWhicheverOfUsBlocked() throws Exception {
        for (boolean iBlocked : new boolean[] {true, false}) {
            jdbc.update("delete from comment");
            jdbc.update("delete from user_block");
            say(ben, "Windy?");
            say(dan, "Brave");
            Hiker blocker = iBlocked ? ben : dan;
            Hiker blocked = iBlocked ? dan : ben;
            assertThat(f.status(blocker, PUT, "/blocks/" + blocked.id(), null)).isEqualTo(204);
            // Dan's comment is still on Anna's hike, and Ben is not told of it, counted or named.
            assertThat(f.count("select count(*) from comment")).isEqualTo(2);
            assertThat(answers(ben)).isEmpty();
            say(anna, "Thanks both");
            assertThat(answers(ben).get(0).get("newPeople").asInt()).isEqualTo(1);
            assertThat(answers(ben).get(0).get("commentCount").asInt()).isEqualTo(1);
            assertThat(raw(ben)).doesNotContain("Dan").doesNotContain(dan.id().toString());
        }
    }

    @Test
    void aBlockBetweenMeAndTheOwnerEndsIt() throws Exception {
        say(ben, "Windy?");
        say(dan, "Brave");
        f.status(anna, PUT, "/blocks/" + ben.id(), null);
        assertThat(answers(ben)).isEmpty();
        assertThat(look(ben, hike)).isEqualTo(404);
        f.status(anna, DELETE, "/blocks/" + ben.id(), null);
        assertThat(answers(ben)).isEmpty();
    }

    @Test
    void aCommentAnAdminHidOneIReportedOrAHiddenPersonsIsNotCounted() throws Exception {
        say(ben, "Windy?");
        UUID id = say(dan, "Brave");
        jdbc.update("update comment set hidden_at = now() where id = ?", id);
        assertThat(answers(ben)).isEmpty();
        jdbc.update("update comment set hidden_at = null where id = ?", id);
        jdbc.update("update app_user set hidden_at = now() where id = ?", dan.id());
        assertThat(answers(ben)).isEmpty();
        jdbc.update("update app_user set hidden_at = null where id = ?", dan.id());
        assertThat(answers(ben)).hasSize(1);
        assertThat(f.status(ben, POST, "/content-reports",
                Map.of("targetType", "COMMENT", "targetId", id, "reason", "ABUSE", "note", ""))).isEqualTo(204);
        assertThat(answers(ben)).isEmpty();
    }

    @Test
    void someoneWhoIsNotMyFriendIsGivenExactlyAsBesideTheirComment() throws Exception {
        say(ben, "Windy?");
        say(dan, "Brave");
        JsonNode beside = f.read(ben, "/hikes/" + hike + "/comments").get(1).get("person");
        assertThat(answers(ben).get(0).get("people").get(0)).isEqualTo(beside);
        assertThat(beside.get("relation").asText()).isEqualTo("NONE");
        assertThat(beside.get("mutualFriends").asInt()).isZero();
    }

    @Test
    void newsHasNoDayAndNoTime() throws Exception {
        say(ben, "Windy?");
        say(anna, "Very");
        ask(ben, dan);
        accept(dan, ben);
        assertThat(answers(ben)).hasSize(1);
        assertThat(accepted(ben)).hasSize(1);
        assertThat(raw(ben)).doesNotContainPattern("\\d{2}:\\d{2}").doesNotContainPattern("\\d{4}-\\d{2}-\\d{2}");
    }

    @Test
    void aDeletedAccountsPartIsGone() throws Exception {
        ask(ben, dan);
        accept(dan, ben);
        say(ben, "Windy?");
        say(anna, "Very");
        say(dan, "Brave");
        assertThat(answers(ben).get(0).get("newPeople").asInt()).isEqualTo(2);
        assertThat(accepted(ben)).hasSize(1);
        deleteAccount(dan);
        assertThat(answers(ben).get(0).get("newPeople").asInt()).isEqualTo(1);
        assertThat(answers(ben).get(0).get("commentCount").asInt()).isEqualTo(1);
        assertThat(accepted(ben)).isEmpty();
        assertThat(raw(ben)).doesNotContain("Dan").doesNotContain("Former member").doesNotContain(dan.id().toString());
        deleteAccount(anna);
        assertThat(answers(ben)).isEmpty();
    }

    private void deleteAccount(Hiker who) throws Exception {
        assertThat(f.status(who, POST, "/me/deletion", Map.of("removeContributions", false, "password", "correct-horse"))).isEqualTo(204);
    }

    @Test
    void theHikeWithTheNewestAnswerIsFirst() throws Exception {
        UUID second = f.share.hike(anna.id(), "FRIENDS", null);
        f.comment(ben, hike, "One");
        f.comment(ben, second, "Two");
        clock.advance(1);
        f.comment(anna, second, "Yes");
        say(anna, "Yes");
        assertThat(answers(ben)).extracting(h -> h.get("hikeId").asText()).containsExactly(hike.toString(), second.toString());
    }

    // ---- My friend request was accepted ----

    private void ask(Hiker from, Hiker to) throws Exception {
        jdbc.update("update app_user set searchable = true where id = ?", to.id());
        assertThat(f.status(from, POST, "/friends/requests", Map.of("userId", to.id()))).isEqualTo(200);
    }

    private String requestFrom(Hiker me, Hiker from) throws Exception {
        for (JsonNode r : f.read(me, "/friends").get("incoming")) {
            if (r.get("person").get("id").asText().equals(from.id().toString())) {
                return r.get("id").asText();
            }
        }
        throw new AssertionError("no request");
    }

    private void accept(Hiker me, Hiker from) throws Exception {
        assertThat(f.status(me, POST, "/friends/requests/" + requestFrom(me, from) + "/accept", null)).isEqualTo(204);
    }

    private int lookAt(Hiker me, Hiker who) throws Exception {
        return f.status(me, POST, "/activity/accepted/" + who.id() + "/seen", null);
    }

    @Test
    void theOneWhoAskedIsToldAndTheOneWhoAcceptedIsNot() throws Exception {
        ask(ben, dan);
        assertThat(accepted(ben)).isEmpty();
        accept(dan, ben);
        JsonNode n = accepted(ben);
        assertThat(n).hasSize(1);
        assertThat(n.get(0).get("person").get("id").asText()).isEqualTo(dan.id().toString());
        assertThat(n.get(0).get("person").get("relation").asText()).isEqualTo("FRIEND");
        assertThat(n.get(0).get("seen").asBoolean()).isFalse();
        assertThat(accepted(dan)).isEmpty();
        // Friends made before this was kept, or by an invite link, are nobody's accepted request.
        assertThat(accepted(anna)).isEmpty();
    }

    @Test
    void lookingAtItKeepsItAsSeenAndOnlyTheOneWhoAskedCan() throws Exception {
        ask(ben, dan);
        accept(dan, ben);
        assertThat(lookAt(dan, ben)).isEqualTo(204);
        assertThat(accepted(ben).get(0).get("seen").asBoolean()).isFalse();
        assertThat(lookAt(ben, dan)).isEqualTo(204);
        assertThat(accepted(ben).get(0).get("seen").asBoolean()).isTrue();
        // Quiet for someone who is no friend, or nobody at all: the answer says nothing.
        assertThat(f.status(ben, POST, "/activity/accepted/" + UUID.randomUUID() + "/seen", null)).isEqualTo(204);
    }

    @Test
    void askingSomeoneWhoAlreadyAskedMeAnswersTheirRequestDeclinedBeforeOrNot() throws Exception {
        ask(ben, dan);
        f.status(dan, POST, "/friends/requests/" + requestFrom(dan, ben) + "/decline", null);
        assertThat(accepted(ben)).isEmpty();
        ask(dan, ben);
        assertThat(accepted(ben)).hasSize(1);
        assertThat(accepted(dan)).isEmpty();
    }

    @Test
    void aDeclinedOrWithdrawnRequestIsNoNewsForAnyone() throws Exception {
        String before = raw(ben);
        ask(ben, dan);
        f.status(dan, POST, "/friends/requests/" + requestFrom(dan, ben) + "/decline", null);
        assertThat(raw(ben)).isEqualTo(before);
        assertThat(raw(dan)).isEqualTo(before);
        String mine = f.read(ben, "/friends").get("outgoing").get(0).get("id").asText();
        f.status(ben, DELETE, "/friends/requests/" + mine, null);
        assertThat(raw(ben)).isEqualTo(before);
        assertThat(raw(dan)).isEqualTo(before);
    }

    @Test
    void endingTheFriendshipOrABlockTakesItAwayAndSaysNothing() throws Exception {
        String before = raw(ben);
        ask(ben, dan);
        accept(dan, ben);
        f.status(dan, DELETE, "/friends/" + ben.id(), null);
        assertThat(raw(ben)).isEqualTo(before);
        ask(ben, dan);
        accept(dan, ben);
        assertThat(accepted(ben)).hasSize(1);
        f.status(dan, PUT, "/blocks/" + ben.id(), null);
        assertThat(raw(ben)).isEqualTo(before);
    }

    @Test
    void anInviteLinkIsNotAnAcceptedRequest() throws Exception {
        String token = f.body(f.call(ben, POST, "/friends/invites")).get("token").asText();
        assertThat(f.status(dan, POST, "/friends/invites/redeem", Map.of("token", token))).isEqualTo(200);
        assertThat(accepted(ben)).isEmpty();
        assertThat(accepted(dan)).isEmpty();
    }

    @Test
    void aHiddenPersonsAcceptanceIsNotListed() throws Exception {
        ask(ben, dan);
        accept(dan, ben);
        jdbc.update("update app_user set hidden_at = now() where id = ?", dan.id());
        assertThat(accepted(ben)).isEmpty();
    }

    @Test
    void signedOutIs401AndUnverifiedIs403() throws Exception {
        assertThat(f.status(null, GET, "/activity/friends", null)).isEqualTo(401);
        assertThat(f.status(null, POST, "/activity/accepted/" + dan.id() + "/seen", null)).isEqualTo(401);
        f.unverify(ben);
        assertThat(f.status(ben, GET, "/activity/friends", null)).isEqualTo(403);
    }
}
