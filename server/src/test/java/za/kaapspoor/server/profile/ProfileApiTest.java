package za.kaapspoor.server.profile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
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
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.hike.ShareFixtures;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/** A person's profile as they, a friend, a stranger and someone they blocked get it. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class ProfileApiTest {

    static final String NOT_FOUND = "We couldn't find that person.";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    PhotoFixtures p;
    ShareFixtures f;
    ProfileFixtures pf;
    String a;
    String friend;
    String stranger;
    UUID owner;
    UUID friendId;
    UUID strangerId;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        p = new PhotoFixtures(mvc, json, jdbc, store);
        f = new ShareFixtures(jdbc);
        pf = new ProfileFixtures(mvc, json, jdbc);
        a = p.register("a@example.com");
        friend = p.register("b@example.com");
        stranger = p.register("c@example.com");
        owner = p.userId("a@example.com");
        friendId = p.userId("b@example.com");
        strangerId = p.userId("c@example.com");
        f.befriend(owner, friendId);
    }

    @AfterEach
    void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    /** Three Friends hikes, an Everyone and a Just me one with tracks, one unfinished, and one with no track. */
    private void sixHikes() {
        pf.tracked(owner, "FRIENDS", 6);
        pf.tracked(owner, "FRIENDS", 7);
        pf.tracked(owner, "FRIENDS", 8);
        pf.tracked(owner, "PUBLIC", 9);
        pf.tracked(owner, "PRIVATE", 10);
        f.hike(owner, "PUBLIC", null, null);
        f.hike(owner, "FRIENDS", null);
    }

    private JsonNode stats(String token) throws Exception {
        return pf.read(token, owner, "profile").get("stats");
    }

    /** The figures of each hike the reader is given, added up: by the profile's list, and by opening each. */
    private double[] addedUp(String token) throws Exception {
        double[] listed = new double[3];
        double[] opened = new double[3];
        for (JsonNode h : pf.hikes(token, owner, 2)) {
            JsonNode one = json.readTree(mvc.perform(get("/api/v1/hikes/" + h.get("id").asText() + "/shared")
                    .header("Authorization", "Bearer " + token)).andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsString());
            for (double[] sum : new double[][] {listed, opened}) {
                JsonNode from = sum == listed ? h : one;
                sum[0]++;
                sum[1] += from.get("distanceM").asDouble();
                sum[2] += from.get("ascentM").asDouble();
            }
        }
        assertThat(listed).containsExactly(opened);
        return listed;
    }

    private void addsUp(String token) throws Exception {
        JsonNode s = stats(token);
        assertThat(new double[] {s.get("hikes").asInt(), s.get("distanceM").asDouble(), s.get("ascentM").asInt()})
                .containsExactly(addedUp(token));
    }

    @Test
    void theOwnerCountsEverythingFinished() throws Exception {
        sixHikes();
        JsonNode s = stats(a);
        assertThat(s.get("hikes").asInt()).isEqualTo(6);
        assertThat(s.get("distanceM").asDouble()).isEqualTo(5 * 12_400);
        assertThat(s.get("ascentM").asInt()).isEqualTo(5 * 860);
        addsUp(a);
        assertThat(pf.read(a, owner, "profile").get("mine").asBoolean()).isTrue();
    }

    @Test
    void aFriendCountsFriendsAndEveryoneByTheFiguresTheyAreShown() throws Exception {
        sixHikes();
        JsonNode s = stats(friend);
        assertThat(s.get("hikes").asInt()).isEqualTo(5);
        // Every one of the four hides its ends: less than the whole, and exactly what the hikes themselves say.
        assertThat(s.get("distanceM").asDouble()).isPositive().isLessThan(4 * 12_400);
        addsUp(friend);
    }

    @Test
    void aStrangerCountsEveryoneOnly() throws Exception {
        sixHikes();
        assertThat(stats(stranger).get("hikes").asInt()).isEqualTo(1);
        addsUp(stranger);
    }

    /**
     * What the hidden length is worked out from: a whole distance or climb beside the part shown.
     *
     * <p>This used to search the answer's text for "12400" and "860", and failed by chance: a hidden end is placed
     * at random, and a walk whose shown part took 10860 seconds has "860" in it. So each number is compared whole.
     * None can equal a whole figure by chance: the parts shown are smaller, and the time is five hours.
     */
    @Test
    void noWholeDistanceOrClimbIsInAnythingAFriendGets() throws Exception {
        UUID hike = pf.tracked(owner, "PUBLIC", 6);
        for (String token : new String[] {friend, stranger}) {
            JsonNode profile = pf.read(token, owner, "profile");
            JsonNode hikes = pf.read(token, owner, "hikes");
            for (JsonNode body : new JsonNode[] {profile, hikes}) {
                assertThat(numbers("", body)).isNotEmpty().allSatisfy(
                        (field, value) -> assertThat(value).as(field).isNotIn(12_400.0, 860.0, 15_000.0));
            }
            assertThat(hikes.get("hikes")).hasSize(1);
            JsonNode listed = hikes.get("hikes").get(0);
            for (JsonNode shown : new JsonNode[] {profile.get("stats"), listed}) {
                aPart(shown.get("distanceM"), 12_400, 10);
                aPart(shown.get("ascentM"), 860, 10);
            }
            // The time is the whole hike's, start to finish, and never the time moving.
            assertThat(listed.get("durationS").asInt()).isEqualTo(5 * 3600);
        }
        // With the ends shown, everyone gets the whole.
        jdbc.update("update hike set hide_ends = false where id = ?", hike);
        assertThat(stats(stranger).get("distanceM").asDouble()).isEqualTo(12_400);
        addsUp(stranger);
    }

    /** Less than the whole, and rounded, so that the whole can't be worked back from it. */
    private static void aPart(JsonNode shown, int whole, int nearest) {
        assertThat(shown.asDouble()).isPositive().isLessThan(whole);
        assertThat(shown.asDouble() % nearest).isZero();
    }

    /** Every number in an answer, however deep and whatever its field is called, one written as text included. */
    private static Map<String, Double> numbers(String at, JsonNode node) {
        Map<String, Double> out = new LinkedHashMap<>();
        if (node.isObject()) {
            node.fields().forEachRemaining(e -> out.putAll(numbers(at + "/" + e.getKey(), e.getValue())));
        } else if (node.isArray()) {
            for (int i = 0; i < node.size(); i++) {
                out.putAll(numbers(at + "/" + i, node.get(i)));
            }
        } else if (node.isNumber() || node.isTextual() && node.asText().matches("\\d+(\\.\\d+)?")) {
            out.put(at, Double.valueOf(node.asText()));
        }
        return out;
    }

    @Test
    void aHikeWhollyInsideItsHiddenEndsAddsNoFigures() throws Exception {
        pf.tracked(owner, "FRIENDS", 0.3);
        JsonNode s = stats(friend);
        assertThat(s.get("hikes").asInt()).isEqualTo(1);
        assertThat(s.get("distanceM").asDouble()).isZero();
        assertThat(s.get("ascentM").asInt()).isZero();
        addsUp(friend);
    }

    @Test
    void aHikeWithNoTrackCountsAsAHikeAndAddsNoDistance() throws Exception {
        f.hike(owner, "FRIENDS", null);
        JsonNode s = stats(friend);
        assertThat(s.get("hikes").asInt()).isEqualTo(1);
        assertThat(s.get("distanceM").asDouble()).isZero();
    }

    @Test
    void aTrackOfAnotherUserAddsNothing() throws Exception {
        UUID theirs = f.track(friendId, ShareFixtures.wkt(ShareFixtures.run(0, 0, 6000, 0, 50)));
        f.hike(owner, "FRIENDS", theirs);
        for (String token : new String[] {a, friend}) {
            assertThat(stats(token).get("hikes").asInt()).isEqualTo(1);
            assertThat(stats(token).get("distanceM").asDouble()).isZero();
        }
    }

    @Test
    void aHikeTheReaderReportedIsNeitherListedNorCounted() throws Exception {
        UUID hike = pf.tracked(owner, "FRIENDS", 6);
        jdbc.update("insert into content_report (id, reporter_id, target_type, target_id, target_user_id, reason, note, created_at)"
                + " values (?, ?, 'HIKE', ?, ?, 'OTHER', '', now())", UUID.randomUUID(), friendId, hike, owner);
        assertThat(stats(friend).get("hikes").asInt()).isZero();
        assertThat(pf.hikes(friend, owner, 20)).isEmpty();
        assertThat(stats(a).get("hikes").asInt()).isEqualTo(1);
    }

    @Test
    void aJustMeHikeChangesNothingAnyoneElseGets() throws Exception {
        sixHikes();
        String before = pf.read(friend, owner, "profile").toString();
        String hikes = pf.read(friend, owner, "hikes").toString();
        pf.tracked(owner, "PRIVATE", 6);
        assertThat(pf.read(friend, owner, "profile").toString()).isEqualTo(before);
        assertThat(pf.read(friend, owner, "hikes").toString()).isEqualTo(hikes);
    }

    private void expectGone(String token, UUID id) throws Exception {
        for (String what : new String[] {"profile", "hikes", "places?region=cape-town"}) {
            pf.ask(token, id, what).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        }
    }

    @Test
    void someoneUnknownDeletedHiddenOrUnverifiedIs404WithTheSameWords() throws Exception {
        sixHikes();
        expectGone(friend, UUID.randomUUID());
        for (String how : new String[] {"deleted_at = now()", "hidden_at = now()", "email_verified = false"}) {
            jdbc.update("update app_user set " + how + " where id = ?", owner);
            expectGone(friend, owner);
            jdbc.update("update app_user set deleted_at = null, hidden_at = null, email_verified = true where id = ?", owner);
        }
        pf.ask(friend, owner, "profile").andExpect(status().isOk());
    }

    @Test
    void aBlockEitherWayIsTheSame404() throws Exception {
        sixHikes();
        f.block(owner, strangerId);
        expectGone(stranger, owner);
        expectGone(a, strangerId);
    }

    @Test
    void aHiddenPersonStillHasTheirOwnProfile() throws Exception {
        sixHikes();
        jdbc.update("update app_user set hidden_at = now() where id = ?", owner);
        assertThat(stats(a).get("hikes").asInt()).isEqualTo(6);
    }

    @Test
    void aStrangerGetsNameAndPictureAndZeroesWhenNothingIsShared() throws Exception {
        UUID avatar = UUID.randomUUID();
        jdbc.update("update app_user set avatar_id = ? where id = ?", avatar, owner);
        pf.tracked(owner, "FRIENDS", 6);
        // They have a friend in common, which a stranger is not told.
        f.befriend(friendId, strangerId);
        JsonNode body = pf.read(stranger, owner, "profile");
        assertThat(body.get("person").get("displayName").asText()).isEqualTo("Sam");
        assertThat(body.get("person").get("avatarUrl").asText()).startsWith("https://api.test/api/v1/pictures/" + avatar + "?")
                .doesNotContain(owner.toString());
        assertThat(body.get("person").get("mutualFriends").asInt()).isZero();
        assertThat(body.get("person").get("relation").asText()).isEqualTo("NONE");
        assertThat(body.get("mine").asBoolean()).isFalse();
        assertThat(body.get("stats").toString()).isEqualTo(
                "{\"hikes\":0,\"distanceM\":0.0,\"ascentM\":0,\"placesTotal\":0,\"placesThisYear\":0}");
        assertThat(body.get("places")).isEmpty();
        List<String> fields = new ArrayList<>();
        body.fieldNames().forEachRemaining(fields::add);
        assertThat(fields).containsExactlyInAnyOrder("person", "mine", "stats", "places");
    }

    @Test
    void aStrangerWhoOpensAnEveryoneHikeIsNotToldOfFriendsInCommon() throws Exception {
        f.befriend(friendId, strangerId);
        UUID hike = f.hike(owner, "PUBLIC", null);
        mvc.perform(get("/api/v1/hikes/" + hike + "/shared").header("Authorization", "Bearer " + stranger))
                .andExpect(status().isOk()).andExpect(jsonPath("$.person.mutualFriends").value(0));
        assertThat(pf.hikes(stranger, owner, 20).get(0).get("person").get("mutualFriends").asInt()).isZero();
    }

    @Test
    void theReaderMustHaveConfirmedTheirAddress() throws Exception {
        String fresh = p.registerUnverified("d@example.com");
        for (UUID id : new UUID[] {owner, UUID.randomUUID()}) {
            pf.ask(fresh, id, "profile").andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.detail").value(Verification.NOT_VERIFIED));
        }
        // Their own is theirs whatever is confirmed.
        pf.ask(fresh, p.userId("d@example.com"), "profile").andExpect(status().isOk());
    }

    @Test
    void signedOutIs401() throws Exception {
        for (String what : new String[] {"profile", "hikes", "places?region=cape-town"}) {
            mvc.perform(get("/api/v1/people/" + owner + "/" + what)).andExpect(status().isUnauthorized());
        }
    }

    // The hikes on it.

    @Test
    void eachReaderGetsTheirOwnShareOfTheHikes() throws Exception {
        sixHikes();
        assertThat(pf.hikes(a, owner, 20)).hasSize(6);
        assertThat(pf.hikes(friend, owner, 20)).hasSize(5);
        assertThat(pf.hikes(stranger, owner, 20)).hasSize(1);
    }

    @Test
    void pagingNeitherRepeatsNorSkips() throws Exception {
        LocalDate day = LocalDate.parse("2026-05-01");
        List<String> made = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            UUID h = f.hike(owner, "FRIENDS", null);
            pf.hikedOn(h, day.plusDays(i / 3)); // several on one day
            made.add(h.toString());
        }
        List<JsonNode> got = pf.hikes(friend, owner, 2);
        assertThat(got).extracting(h -> h.get("id").asText()).containsExactlyInAnyOrderElementsOf(made);
        assertThat(got).extracting(h -> h.get("date").asText()).isSortedAccordingTo(java.util.Comparator.reverseOrder());
        pf.ask(friend, owner, "hikes?before=nonsense").andExpect(status().isBadRequest());
        pf.ask(friend, owner, "hikes?limit=0").andExpect(status().isBadRequest());
    }

    /** Not the hour, in the hikes, their order or the link to the next page: two finish orders, one answer. */
    @Test
    void nothingFinerThanTheDayIsSaid() throws Exception {
        Instant noon = Instant.parse("2026-05-01T10:00:00Z");
        UUID one = f.hike(owner, "FRIENDS", null, noon.plusSeconds(1234));
        UUID two = f.hike(owner, "FRIENDS", null, noon.plusSeconds(4321));
        String before = pf.read(friend, owner, "hikes?limit=1").toString();
        String all = pf.read(friend, owner, "hikes").toString();
        jdbc.update("update hike set finished_at = finished_at + interval '2 hours', started_at = started_at + interval '2 hours'"
                + " where id = ?", one);
        assertThat(pf.read(friend, owner, "hikes?limit=1").toString()).isEqualTo(before);
        assertThat(pf.read(friend, owner, "hikes").toString()).isEqualTo(all).contains(two.toString());
        String next = json.readTree(before).get("next").asText();
        assertThat(new String(java.util.Base64.getUrlDecoder().decode(next))).matches("2026-05-01\\|[0-9a-f-]{36}");
    }
}
