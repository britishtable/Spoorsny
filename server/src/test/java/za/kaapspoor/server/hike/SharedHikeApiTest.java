package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.hike.ShareFixtures.run;
import static za.kaapspoor.server.hike.ShareFixtures.wkt;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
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
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/** One hike, as the people it is shared with get it: never the notes, the summary, the clock times or the hidden ends. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class SharedHikeApiTest {

    static final String NOT_FOUND = "We couldn't find that hike.";
    static final String A = "a@example.com";
    static final String B = "b@example.com";
    static final String C = "c@example.com";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired SharedHikeService sharedHikes;

    PhotoFixtures p;
    ShareFixtures f;
    String a;
    String b;
    String c;
    UUID owner;
    UUID friend;
    UUID stranger;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        p = new PhotoFixtures(mvc, json, jdbc, store);
        f = new ShareFixtures(jdbc);
        a = p.register(A);
        b = p.register(B);
        c = p.register(C);
        owner = p.userId(A);
        friend = p.userId(B);
        stranger = p.userId(C);
        jdbc.update("update app_user set display_name = 'Sam van Wyk' where id = ?", owner);
        f.befriend(owner, friend);
        jdbc.update("insert into route (id, title, area, updated_at) values ('share-r', 'R1', '{Cape Town}', now())"
                + " on conflict do nothing");
    }

    @AfterEach
    void tidy() {
        wipe();
    }

    private void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private ResultActions shared(String token, UUID hike) throws Exception {
        return mvc.perform(get("/api/v1/hikes/" + hike + "/shared").header("Authorization", "Bearer " + token));
    }

    private JsonNode sharedOk(String token, UUID hike) throws Exception {
        return json.readTree(shared(token, hike).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    /** A finished hike of the owner's with a line 2 km due north, a vertex every 50 m. */
    private UUID hikeWithLine(String visibility) {
        return f.hike(owner, visibility, wkt(run(0, 0, 0, 2000, 50)));
    }

    private static int points(JsonNode line) {
        int n = 0;
        for (JsonNode segment : line) {
            n += segment.size();
        }
        return n;
    }

    @Test
    void aFriendGetsTheHikeWithItsFigures() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        jdbc.update("update hike set description = 'Up the gorge and down the ravine', hiked_on = '2026-07-14',"
                + " review_enjoyment = 5, review_note = 'Lovely' where id = ?", hike);
        JsonNode h = sharedOk(b, hike);
        assertThat(h.get("id").asText()).isEqualTo(hike.toString());
        assertThat(h.get("mine").asBoolean()).isFalse();
        assertThat(h.get("person").get("id").asText()).isEqualTo(owner.toString());
        assertThat(h.get("person").get("displayName").asText()).isEqualTo("Sam van Wyk");
        assertThat(h.get("person").get("initials").asText()).isEqualTo("SV");
        assertThat(h.get("person").get("relation").asText()).isEqualTo("FRIEND");
        assertThat(h.get("title").asText()).isEqualTo("Tokai loop");
        assertThat(h.get("routeId").isNull()).isTrue();
        assertThat(h.get("date").asText()).isEqualTo("2026-07-14");
        // The distance and climb are for the part of the line that is sent, to 10 m. The time is the whole hike's,
        // from start to finish: five hours in the fixture, of which 4 h 10 moving.
        double share = f.lengthM(json.treeToValue(h.get("line"), double[][][].class)) / 2000;
        assertThat(share).isLessThan(0.6);
        assertThat(h.get("distanceM").asDouble()).isCloseTo(12400 * share, within(40.0));
        assertThat(h.get("ascentM").asInt()).isCloseTo((int) (860 * share), within(10));
        assertThat(h.get("durationS").asInt()).isEqualTo(5 * 3600);
        assertThat(h.get("endsHidden").asBoolean()).isTrue();
        assertThat(h.get("description").asText()).isEqualTo("Up the gorge and down the ravine");
        assertThat(h.get("review").get("enjoyment").asInt()).isEqualTo(5);
        assertThat(h.get("review").get("note").asText()).isEqualTo("Lovely");
        assertThat(h.get("line").size()).isEqualTo(1);
        JsonNode bbox = h.get("bbox");
        assertThat(bbox.size()).isEqualTo(4);
        // The box is the sent line's, so it too stops short of where the hike starts and ends.
        JsonNode first = h.get("line").get(0).get(0);
        JsonNode last = h.get("line").get(0).get(h.get("line").get(0).size() - 1);
        assertThat(bbox.get(1).asDouble()).isEqualTo(first.get(1).asDouble());
        assertThat(bbox.get(3).asDouble()).isEqualTo(last.get(1).asDouble());
        assertThat(h.get("photos").size()).isZero();
    }

    @Test
    void theDateIsTheSouthAfricanDayItFinishedWhenNoneWasGiven() throws Exception {
        UUID hike = f.hike(owner, "FRIENDS", null, java.time.Instant.parse("2026-07-14T22:30:00Z"));
        assertThat(sharedOk(b, hike).get("date").asText()).isEqualTo("2026-07-15");
    }

    @Test
    void theOwnerGetsMineTrue() throws Exception {
        UUID hike = hikeWithLine("PRIVATE");
        JsonNode h = sharedOk(a, hike);
        assertThat(h.get("mine").asBoolean()).isTrue();
        assertThat(h.get("person").get("displayName").asText()).isEqualTo("Sam van Wyk");
        assertThat(points(h.get("line"))).isEqualTo(41);
        assertThat(h.get("distanceM").asDouble()).isEqualTo(12400);
        assertThat(h.get("ascentM").asInt()).isEqualTo(860);
        assertThat(h.get("durationS").asInt()).isEqualTo(5 * 3600);
        assertThat(h.get("endsHidden").asBoolean()).isFalse();
    }

    /** The figures as the owner's phone sends them: the hike's own, with the times in the summary. */
    private void measured(UUID hike, double distanceM, int ascentM, int elapsedS) {
        jdbc.update("update hike set distance_m = ?, ascent_m = ? where id = ?", distanceM, ascentM, hike);
        summarised(hike, "{\"elapsedS\":" + elapsedS + ",\"stoppedS\":3990}");
    }

    private void summarised(UUID hike, String actual) {
        jdbc.update("update hike set summary = ('{\"version\":1,\"actual\":' || ? || '}')::jsonb where id = ?", actual, hike);
    }

    private static void figures(JsonNode h, double distanceM, int ascentM, int durationS) {
        assertThat(h.get("distanceM").asDouble()).isEqualTo(distanceM);
        assertThat(h.get("ascentM").asInt()).isEqualTo(ascentM);
        assertThat(h.get("durationS").asInt()).isEqualTo(durationS);
    }

    private JsonNode read(String token, String path) throws Exception {
        return json.readTree(mvc.perform(get("/api/v1" + path).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private JsonNode listed(String token) throws Exception {
        return read(token, "/friends/hikes").get("hikes").get(0);
    }

    private JsonNode stats(String token) throws Exception {
        return read(token, "/people/" + owner + "/profile").get("stats");
    }

    @Test
    void withItsEndsShownOthersGetExactlyTheFiguresItsOwnerReads() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        jdbc.update("update hike set hide_ends = false where id = ?", hike);
        // Before there is a summary: from start to finish.
        figures(sharedOk(b, hike), 12400, 860, 5 * 3600);
        measured(hike, 12150, 845, 17990);
        for (JsonNode h : new JsonNode[] {sharedOk(b, hike), sharedOk(a, hike), asFriendsOk(a, hike), listed(b)}) {
            figures(h, 12150, 845, 5 * 3600);
        }
        for (String token : new String[] {a, b}) {
            assertThat(stats(token).get("distanceM").asDouble()).isEqualTo(12150);
            assertThat(stats(token).get("ascentM").asInt()).isEqualTo(845);
        }
    }

    @Test
    void withItsEndsHiddenOthersGetTheWholeTimeAndPartOfTheDistanceAndItsOwnersTotalsStayWhole() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        measured(hike, 12150, 845, 17990);
        for (JsonNode h : new JsonNode[] {sharedOk(b, hike), asFriendsOk(a, hike), listed(b), withoutEndsOk(hike)}) {
            assertThat(h.get("durationS").asInt()).isEqualTo(5 * 3600);
            assertThat(h.get("distanceM").asDouble()).isPositive().isLessThan(0.6 * 12150);
            assertThat(h.get("ascentM").asInt()).isPositive().isLessThan((int) (0.6 * 845));
        }
        assertThat(stats(a).get("distanceM").asDouble()).isEqualTo(12150);
        assertThat(stats(a).get("ascentM").asInt()).isEqualTo(845);
        assertThat(stats(b).get("distanceM").asDouble()).isEqualTo(listed(b).get("distanceM").asDouble());
    }

    @Test
    void theSwitchGivesOthersTheWholeDistanceAndClimbBesideTheSameCutLine() throws Exception {
        assertThat(FiguresOthersSee.NOW).isEqualTo(FiguresOthersSee.SHOWN_PART);
        UUID hike = hikeWithLine("FRIENDS");
        JsonNode part = sharedOk(b, hike);
        ReflectionTestUtils.setField(sharedHikes, "othersSee", FiguresOthersSee.WHOLE_HIKE);
        try {
            JsonNode whole = sharedOk(b, hike);
            assertThat(whole.get("line")).isEqualTo(part.get("line"));
            assertThat(whole.get("endsHidden").asBoolean()).isTrue();
            for (JsonNode h : new JsonNode[] {whole, listed(b), withoutEndsOk(hike)}) {
                figures(h, 12400, 860, 5 * 3600);
            }
            assertThat(stats(b).get("distanceM").asDouble()).isEqualTo(12400);
        } finally {
            ReflectionTestUtils.setField(sharedHikes, "othersSee", FiguresOthersSee.NOW);
        }
        assertThat(sharedOk(b, hike).get("distanceM")).isEqualTo(part.get("distanceM"));
    }

    @Test
    void aSummaryGivesItsTimeWhenItIsSoundAndNoOtherFigure() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        jdbc.update("update hike set hide_ends = false where id = ?", hike);
        for (String actual : new String[] {"null", "[]", "\"x\"", "{}",
                "{\"distanceM\":12,\"ascentM\":1,\"elapsedS\":0}",
                "{\"distanceM\":1e400,\"ascentM\":-1,\"elapsedS\":1e400}", "{\"elapsedS\":\"12\"}"}) {
            summarised(hike, actual);
            figures(sharedOk(b, hike), 12400, 860, 5 * 3600);
        }
    }

    @Test
    void aHikeWithNoTimesOfItsOwnTookAsLongAsItsLineAndNeverItsMovingTime() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        jdbc.update("update hike set started_at = null, finished_at = null, hiked_on = '2026-07-14', share_confirmed = true where id = ?", hike);
        assertThat(sharedOk(b, hike).get("durationS").isNull()).isTrue();
        jdbc.update("update hike set line_started_at = '2026-07-14T06:00:00Z', line_ended_at = '2026-07-14T10:30:00Z'");
        assertThat(sharedOk(b, hike).get("durationS").asInt()).isEqualTo(16200);
    }

    @Test
    void theTimeOfTheSummaryIsGivenOnlyWhenStartAndFinishAreNotKnown() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        measured(hike, 12400, 860, 17990);
        for (JsonNode h : new JsonNode[] {sharedOk(b, hike), sharedOk(a, hike), listed(b), withoutEndsOk(hike)}) {
            assertThat(h.get("durationS").asInt()).isEqualTo(5 * 3600);
        }
        jdbc.update("update hike set started_at = null, finished_at = null, hiked_on = '2026-07-14', share_confirmed = true where id = ?", hike);
        assertThat(sharedOk(b, hike).get("durationS").asInt()).isEqualTo(17990);
    }

    private ResultActions asFriends(String token, UUID hike) throws Exception {
        return mvc.perform(get("/api/v1/hikes/" + hike + "/shared?asFriends=true").header("Authorization", "Bearer " + token));
    }

    private JsonNode asFriendsOk(String token, UUID hike) throws Exception {
        return json.readTree(asFriends(token, hike).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    /** What is left of an answer without the parts that say who is asking. */
    private static JsonNode apartFromTheReader(JsonNode h) {
        ObjectNode o = h.deepCopy();
        o.remove("mine");
        ((ObjectNode) o.get("person")).remove("relation");
        o.get("photos").forEach(photo -> ((ObjectNode) photo).remove("thumbUrl"));
        return o;
    }

    @Test
    void theOwnerCanAskForWhatFriendsGetAndGetsExactlyThat() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        f.photo(owner, hike, ShareFixtures.at(0, 1000), 600);
        UUID atHome = f.photo(owner, hike, ShareFixtures.at(0, 50), 900);
        UUID takenDown = f.photo(owner, hike, ShareFixtures.at(0, 1000), 300);
        jdbc.update("update photo set hidden_at = now() where id = ?", takenDown);
        JsonNode mine = asFriendsOk(a, hike);
        assertThat(mine.get("mine").asBoolean()).isTrue();
        assertThat(apartFromTheReader(mine)).isEqualTo(apartFromTheReader(sharedOk(b, hike)));
        assertThat(mine.get("endsHidden").asBoolean()).isTrue();
        assertThat(mine.get("distanceM").asDouble()).isLessThan(12400);
        assertThat(mine.get("photos").size()).isEqualTo(2);
        assertThat(photo(mine, atHome).get("pin").isNull()).isTrue();
        assertThat(mine.toString()).doesNotContainPattern("\\d{4}-\\d{2}-\\d{2}T");
        // With the ends shown, and with nothing asked for, it is the whole line.
        jdbc.update("update hike set hide_ends = false where id = ?", hike);
        assertThat(apartFromTheReader(asFriendsOk(a, hike))).isEqualTo(apartFromTheReader(sharedOk(b, hike)));
        assertThat(points(asFriendsOk(a, hike).get("line"))).isEqualTo(41);
    }

    @Test
    void theOwnerAskingForWhatFriendsGetIsTold404WhileFriendsGetNothing() throws Exception {
        asFriends(a, hikeWithLine("PRIVATE")).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        asFriends(a, f.hike(owner, "FRIENDS", null, null)).andExpect(status().isNotFound());
        UUID hike = hikeWithLine("PUBLIC");
        asFriends(a, hike).andExpect(status().isOk());
        jdbc.update("update hike set hidden_at = now() where id = ?", hike);
        asFriends(a, hike).andExpect(status().isNotFound());
        shared(a, hike).andExpect(status().isOk());
    }

    @Test
    void askingForWhatFriendsGetChangesNothingForAnyoneElse() throws Exception {
        UUID friends = hikeWithLine("FRIENDS");
        assertThat(asFriendsOk(b, friends)).isEqualTo(sharedOk(b, friends));
        asFriends(c, friends).andExpect(status().isNotFound());
        assertThat(asFriendsOk(c, hikeWithLine("PUBLIC")).get("endsHidden").asBoolean()).isTrue();
    }

    @Test
    void withHideEndsOffTheFiguresAreTheWholeHikes() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        jdbc.update("update hike set hide_ends = false where id = ?", hike);
        JsonNode h = sharedOk(b, hike);
        assertThat(points(h.get("line"))).isEqualTo(41);
        assertThat(h.get("distanceM").asDouble()).isEqualTo(12400);
        assertThat(h.get("endsHidden").asBoolean()).isFalse();
    }

    @Test
    void aHikeThatNeverLeavesItsHiddenZoneHasNoLineAndNoFigures() throws Exception {
        UUID hike = f.hike(owner, "FRIENDS", wkt(run(0, 0, 0, 280, 20)));
        nothingOfWhere(sharedOk(b, hike));
    }

    @Test
    void aHikeWithoutItsZonesSendsOthersNoLineNoBoxNoPinsAndNoFigures() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        UUID mid = f.photo(owner, hike, ShareFixtures.at(0, 1000), 600);
        jdbc.update("update hike set end_zone_id = null");
        JsonNode h = sharedOk(b, hike);
        nothingOfWhere(h);
        assertThat(photo(h, mid).get("pin").isNull()).isTrue();
        assertThat(points(sharedOk(a, hike).get("line"))).isEqualTo(41);
        assertThat(photo(sharedOk(a, hike), mid).get("pin").isNull()).isFalse();
    }

    private static void nothingOfWhere(JsonNode h) {
        for (String field : new String[] {"line", "bbox", "distanceM", "ascentM"}) {
            assertThat(h.get(field).isNull()).as(field).isTrue();
        }
        assertThat(h.get("endsHidden").asBoolean()).isFalse();
    }

    @Test
    void aStrangerGetsAnEveryoneHikeAndNotAFriendsOne() throws Exception {
        shared(c, hikeWithLine("PUBLIC")).andExpect(status().isOk())
                .andExpect(jsonPath("$.person.relation").value("NONE"));
        shared(c, hikeWithLine("FRIENDS")).andExpect(status().isNotFound());
    }

    @Test
    void notAllowedAndUnknownAreTheSame404() throws Exception {
        UUID hidden = hikeWithLine("PRIVATE");
        UUID unknown = UUID.randomUUID();
        String notAllowed = shared(b, hidden).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value(NOT_FOUND)).andReturn().getResponse().getContentAsString();
        String notThere = shared(b, unknown).andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
        // The only difference is the address asked for, which the body repeats.
        assertThat(notAllowed.replace(hidden.toString(), "ID")).isEqualTo(notThere.replace(unknown.toString(), "ID"));
    }

    @Test
    void theBodyNeverCarriesNotesOrTheSummary() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        jdbc.update("update hike set notes = 'SECRET-NOTE', route_id = 'share-r',"
                + " summary = '{\"line\":[[18.4,-33.95]],\"text\":\"SECRET-SUMMARY\"}'::jsonb where id = ?", hike);
        jdbc.update("insert into route_note (user_id, route_id, notes, client_updated_at, revision, received_at)"
                + " values (?, 'share-r', 'SECRET-ROUTE-NOTE', now(), 1, now())", owner);
        for (String token : new String[] {b, a}) {
            String body = shared(token, hike).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
            assertThat(body).doesNotContain("SECRET-NOTE").doesNotContain("SECRET-SUMMARY").doesNotContain("SECRET-ROUTE-NOTE")
                    .doesNotContain("\"notes\"").doesNotContain("\"summary\"").doesNotContain("otesVisibility");
        }
    }

    @Test
    void noClockTimesAreSent() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        String body = shared(b, hike).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("startedAt").doesNotContain("finishedAt").doesNotContain("updatedAt")
                .doesNotContain("endedAt").doesNotContain("addedAt");
        // Nothing in the body is a moment in time at all: the day is the only date.
        assertThat(body).doesNotContainPattern("\\d{4}-\\d{2}-\\d{2}T");
    }

    @Test
    void aHikeWithNoLineKeepsItsRoute() throws Exception {
        UUID hike = f.hike(owner, "FRIENDS", null);
        String route = "share-r";
        jdbc.update("update hike set route_id = ? where id = ?", route, hike);
        JsonNode h = sharedOk(b, hike);
        assertThat(h.get("line").isNull()).isTrue();
        assertThat(h.get("bbox").isNull()).isTrue();
        assertThat(h.get("routeId").asText()).isEqualTo(route);
        assertThat(h.get("distanceM").isNull()).isTrue();
        assertThat(h.get("ascentM").isNull()).isTrue();
        // With no line, the time is from when it started to when it finished: five hours in the fixture.
        assertThat(h.get("durationS").asInt()).isEqualTo(5 * 3600);
    }

    @Test
    void othersAreToldDistanceOnlyForAHikeWithALine() throws Exception {
        UUID noLine = f.hike(owner, "FRIENDS", null);
        UUID withLine = hikeWithLine("FRIENDS");
        jdbc.update("update hike set hide_ends = false, distance_m = 9100, ascent_m = 410");
        figures(sharedOk(b, withLine), 9100, 410, 5 * 3600);
        for (JsonNode h : new JsonNode[] {sharedOk(b, noLine), asFriendsOk(a, noLine)}) {
            assertThat(h.get("distanceM").isNull()).isTrue();
            assertThat(h.get("ascentM").isNull()).isTrue();
        }
        assertThat(stats(b).get("distanceM").asDouble()).isEqualTo(9100);
    }

    @Test
    void theLineIsTheTrimmedOne() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        JsonNode mine = sharedOk(a, hike).get("line");
        JsonNode theirs = sharedOk(b, hike).get("line");
        assertThat(points(mine)).isEqualTo(41);
        assertThat(points(theirs)).isLessThan(points(mine));
        double[][][] line = json.treeToValue(theirs, double[][][].class);
        assertThat(f.metresFrom(line, ShareFixtures.at(0, 0))).isGreaterThan(299.9);
        assertThat(f.metresFrom(line, ShareFixtures.at(0, 2000))).isGreaterThan(299.9);
    }

    @Test
    void endingTheFriendshipMakesIt404() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        shared(b, hike).andExpect(status().isOk());
        jdbc.update("delete from friendship");
        shared(b, hike).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
    }

    @Test
    void makingItJustMeMakesIt404() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        shared(b, hike).andExpect(status().isOk());
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        shared(b, hike).andExpect(status().isNotFound());
    }

    @Test
    void blockByTheOwnerMakesIt404() throws Exception {
        UUID hike = hikeWithLine("PUBLIC");
        f.block(owner, friend);
        shared(b, hike).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
    }

    @Test
    void blockByTheViewerMakesIt404() throws Exception {
        UUID hike = hikeWithLine("PUBLIC");
        f.block(friend, owner);
        shared(b, hike).andExpect(status().isNotFound());
    }

    @Test
    void anUnfinishedOrDeletedOrHiddenHikeIs404ForAFriend() throws Exception {
        UUID unfinished = f.hike(owner, "FRIENDS", null, null);
        shared(b, unfinished).andExpect(status().isNotFound());
        shared(a, unfinished).andExpect(status().isOk()).andExpect(jsonPath("$.date").isEmpty());
        UUID deleted = hikeWithLine("FRIENDS");
        jdbc.update("update hike set deleted_at = now() where id = ?", deleted);
        shared(b, deleted).andExpect(status().isNotFound());
        shared(a, deleted).andExpect(status().isNotFound());
        UUID hidden = hikeWithLine("FRIENDS");
        jdbc.update("update hike set hidden_at = now() where id = ?", hidden);
        shared(b, hidden).andExpect(status().isNotFound());
    }

    @Test
    void anUnverifiedAccountOpensNobodyElsesHike() throws Exception {
        UUID hike = hikeWithLine("PUBLIC");
        String d = p.registerUnverified("d@example.com");
        shared(d, hike).andExpect(status().isForbidden());
        // The same answer for a hike that isn't there, so nothing is learnt from it.
        shared(d, UUID.randomUUID()).andExpect(status().isForbidden());
    }

    private JsonNode photo(JsonNode hike, UUID id) {
        for (JsonNode ph : hike.get("photos")) {
            if (ph.get("id").asText().equals(id.toString())) {
                return ph;
            }
        }
        return null;
    }

    @Test
    void aFriendGetsThePhotosWithThumbnailLinks() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        UUID late = f.photo(owner, hike, ShareFixtures.at(0, 1200), 100);
        UUID early = f.photo(owner, hike, ShareFixtures.at(0, 800), 5000);
        UUID undated = f.photo(owner, hike, null, 0);
        jdbc.update("update photo set taken_at = null where id = ?", undated);
        JsonNode photos = sharedOk(b, hike).get("photos");
        assertThat(photos.size()).isEqualTo(3);
        // By when they were taken, a photo with no time last.
        assertThat(photos.get(0).get("id").asText()).isEqualTo(early.toString());
        assertThat(photos.get(1).get("id").asText()).isEqualTo(late.toString());
        assertThat(photos.get(2).get("id").asText()).isEqualTo(undated.toString());
        for (JsonNode ph : photos) {
            assertThat(ph.get("thumbUrl").asText())
                    .startsWith("https://api.test/api/v1/photos/" + ph.get("id").asText() + "/shared/thumb?");
            assertThat(ph.get("description").asText()).isEqualTo("The view");
            assertThat(ph.get("width").asInt()).isEqualTo(1600);
            assertThat(ph.get("height").asInt()).isEqualTo(1200);
        }
        assertThat(photos.get(2).get("pin").isNull()).isTrue();
    }

    @Test
    void aPhotosTimeIsItsOwnersOnly() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        UUID id = f.photo(owner, hike, ShareFixtures.at(0, 1000), 600);
        JsonNode theirs = sharedOk(b, hike);
        assertThat(photo(theirs, id).get("takenAt").isNull()).isTrue();
        assertThat(theirs.toString()).doesNotContainPattern("\\d{4}-\\d{2}-\\d{2}T");
        assertThat(photo(sharedOk(a, hike), id).get("takenAt").isNull()).isFalse();
    }

    @Test
    void aPhotoInsideAHiddenEndHasNoPinForAFriend() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        UUID atTheDoor = f.photo(owner, hike, ShareFixtures.at(0, 100), 600);
        UUID atTheFinish = f.photo(owner, hike, ShareFixtures.at(20, 1900), 60);
        JsonNode h = sharedOk(b, hike);
        // The photo is still shown; only where it was taken is kept back.
        assertThat(photo(h, atTheDoor).get("pin").isNull()).isTrue();
        assertThat(photo(h, atTheFinish).get("pin").isNull()).isTrue();
        assertThat(photo(h, atTheDoor).get("thumbUrl").asText()).isNotEmpty();
    }

    @Test
    void aPhotoInsideAHiddenEndKeepsItsPinForItsOwner() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        UUID atTheDoor = f.photo(owner, hike, ShareFixtures.at(0, 100), 600);
        JsonNode pin = photo(sharedOk(a, hike), atTheDoor).get("pin");
        assertThat(pin.get(0).asDouble()).isCloseTo(ShareFixtures.at(0, 100)[0], org.assertj.core.api.Assertions.within(1e-6));
        assertThat(pin.get(1).asDouble()).isCloseTo(ShareFixtures.at(0, 100)[1], org.assertj.core.api.Assertions.within(1e-6));
    }

    @Test
    void aPhotoMidHikeKeepsItsPin() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        UUID mid = f.photo(owner, hike, ShareFixtures.at(0, 1000), 600);
        JsonNode pin = photo(sharedOk(b, hike), mid).get("pin");
        assertThat(pin.size()).isEqualTo(2);
        assertThat(pin.get(1).asDouble()).isCloseTo(ShareFixtures.at(0, 1000)[1], org.assertj.core.api.Assertions.within(1e-6));
    }

    @Test
    void aPinJustOutsideTheHiddenZoneIsSentAndOneJustInsideIsNot() throws Exception {
        UUID hike = f.hike(owner, "FRIENDS", wkt(run(0, 0, 0, 5000, 50)));
        // 400 m from the start: past the 300 m promised, and inside the zone wherever its centre fell.
        UUID beacon = f.photo(owner, hike, ShareFixtures.at(0, 400), 700);
        UUID inside = f.photo(owner, hike, fromStartZone(690), 600);
        UUID outside = f.photo(owner, hike, fromStartZone(710), 500);
        JsonNode h = sharedOk(b, hike);
        assertThat(photo(h, beacon).get("pin").isNull()).isTrue();
        assertThat(photo(h, inside).get("pin").isNull()).isTrue();
        assertThat(photo(h, outside).get("pin").isNull()).isFalse();
    }

    /** A point so many metres due south of the centre of the hike's start zone. */
    private double[] fromStartZone(double metres) {
        return jdbc.queryForObject("select ST_X(p), ST_Y(p) from (select ST_Project(z.centre, ?, pi())::geometry as p"
                        + " from hike h join hide_zone z on z.id = h.start_zone_id) x",
                (rs, n) -> new double[] {rs.getDouble(1), rs.getDouble(2)}, metres);
    }

    @Test
    void withHideEndsOffEveryPinIsSent() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        jdbc.update("update hike set hide_ends = false where id = ?", hike);
        UUID atTheDoor = f.photo(owner, hike, ShareFixtures.at(0, 100), 600);
        UUID mid = f.photo(owner, hike, ShareFixtures.at(0, 1000), 500);
        JsonNode h = sharedOk(b, hike);
        assertThat(photo(h, atTheDoor).get("pin").isNull()).isFalse();
        assertThat(photo(h, mid).get("pin").isNull()).isFalse();
    }

    @Test
    void withNoLineNoPinIsSentToOthers() throws Exception {
        // Nothing says where this hike's ends are, so no pin can be shown to be outside them.
        UUID noLine = f.hike(owner, "FRIENDS", null);
        UUID first = f.photo(owner, noLine, ShareFixtures.at(0, 1000), 600);
        assertThat(photo(sharedOk(b, noLine), first).get("pin").isNull()).isTrue();
        assertThat(photo(sharedOk(a, noLine), first).get("pin").isNull()).isFalse();
    }

    @Test
    void aHiddenPhotoIsLeftOutForOthers() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        UUID kept = f.photo(owner, hike, ShareFixtures.at(0, 1000), 600);
        UUID hidden = f.photo(owner, hike, ShareFixtures.at(0, 1100), 500);
        jdbc.update("update photo set hidden_at = now() where id = ?", hidden);
        JsonNode theirs = sharedOk(b, hike);
        assertThat(theirs.get("photos").size()).isEqualTo(1);
        assertThat(photo(theirs, kept)).isNotNull();
        assertThat(sharedOk(a, hike).get("photos").size()).isEqualTo(2);
    }

    @Test
    void aDeletedPhotoIsLeftOut() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        UUID deleted = f.photo(owner, hike, ShareFixtures.at(0, 1000), 600);
        jdbc.update("update photo set deleted_at = now() where id = ?", deleted);
        assertThat(sharedOk(b, hike).get("photos").size()).isZero();
        assertThat(sharedOk(a, hike).get("photos").size()).isZero();
    }

    private ResultActions withoutEnds(String token, UUID hike) throws Exception {
        return mvc.perform(get("/api/v1/hikes/" + hike + "/without-ends").header("Authorization", "Bearer " + token));
    }

    private JsonNode withoutEndsOk(UUID hike) throws Exception {
        return json.readTree(withoutEnds(a, hike).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    @Test
    void theOwnerGetsTheirHikeWithoutItsEndsJustAsAFriendSeesIt() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        JsonNode mine = withoutEndsOk(hike);
        JsonNode friends = sharedOk(b, hike);
        assertThat(points(mine.get("line"))).isPositive();
        for (String field : new String[] {"line", "distanceM", "ascentM", "durationS"}) {
            assertThat(mine.get(field)).as(field).isEqualTo(friends.get(field));
        }
        // Just me too: a picture can be made of any hike.
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        assertThat(withoutEndsOk(hike)).isEqualTo(mine);
    }

    @Test
    void theEndsAreCutThereWhateverTheServerHasForHideTheEnds() throws Exception {
        UUID hike = hikeWithLine("FRIENDS");
        JsonNode hidden = withoutEndsOk(hike);
        jdbc.update("update hike set hide_ends = false where id = ?", hike);
        assertThat(withoutEndsOk(hike)).isEqualTo(hidden);
    }

    @Test
    void aHikeInsideItsHiddenZoneOrWithoutZonesIsGivenWithNoLineAndNoFigures() throws Exception {
        UUID small = f.hike(owner, "FRIENDS", wkt(run(0, 0, 0, 200, 50)));
        UUID unzoned = hikeWithLine("FRIENDS");
        jdbc.update("update hike set start_zone_id = null, end_zone_id = null where id = ?", unzoned);
        for (UUID hike : new UUID[] {small, unzoned}) {
            JsonNode h = withoutEndsOk(hike);
            for (String field : new String[] {"line", "distanceM", "ascentM"}) {
                assertThat(h.get(field).isNull()).as(field).isTrue();
            }
            assertThat(h.get("durationS").asInt()).isEqualTo(5 * 3600);
        }
    }

    @Test
    void onlyTheOwnerGetsAHikeWithoutItsEndsAndOnlyOnceItsLineIsHere() throws Exception {
        UUID everyones = hikeWithLine("PUBLIC");
        withoutEnds(b, everyones).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        withoutEnds(a, UUID.randomUUID()).andExpect(status().isNotFound()).andExpect(jsonPath("$.detail").value(NOT_FOUND));
        withoutEnds(a, f.hike(owner, "FRIENDS", null)).andExpect(status().isNotFound());
        jdbc.update("update hike set deleted_at = now() where id = ?", everyones);
        withoutEnds(a, everyones).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/hikes/" + everyones + "/without-ends")).andExpect(status().isUnauthorized());
    }

    @Test
    void signedOutIs401() throws Exception {
        UUID hike = hikeWithLine("PUBLIC");
        mvc.perform(get("/api/v1/hikes/" + hike + "/shared")).andExpect(status().isUnauthorized());
    }
}
