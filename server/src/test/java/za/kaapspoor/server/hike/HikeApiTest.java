package za.kaapspoor.server.hike;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
class HikeApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    @BeforeEach
    void clean() {
        clock.reset();
        TestData.wipe(jdbc);
        jdbc.update("delete from route where id in ('r-1', 'r-old')");
        jdbc.update("insert into route (id, title, area, updated_at) values ('r-1', 'R1', '{Cape Town}', now())");
        jdbc.update("insert into route (id, title, area, retired_at, updated_at)"
                + " values ('r-old', 'Old', '{Cape Town}', now(), now())");
    }

    private String register(String email) throws Exception {
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", email, "password", "correct-horse", "displayName", "Sam"))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("accessToken").asText();
    }

    private ObjectNode body(String notes, Instant updatedAt) {
        ObjectNode n = json.createObjectNode();
        n.put("routeId", "r-1");
        n.putNull("date");
        n.put("notes", notes);
        n.put("visibility", "PRIVATE");
        n.put("notesVisibility", "PRIVATE");
        n.putNull("plan");
        n.putNull("startedAt");
        n.putNull("finishedAt");
        n.put("updatedAt", updatedAt.toString());
        n.put("deleted", false);
        return n;
    }

    private ResultActions putRaw(String token, UUID id, ObjectNode body) throws Exception {
        return mvc.perform(put("/api/v1/hikes/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    private JsonNode putOk(String token, UUID id, ObjectNode body) throws Exception {
        String s = putRaw(token, id, body).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    private JsonNode feed(String token, String query) throws Exception {
        String s = mvc.perform(get("/api/v1/hikes" + query).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    private Instant at(long secondsFromNow) {
        return clock.instant().plusSeconds(secondsFromNow);
    }

    @Test
    void aTimeIsComparedToTheMillisecondTheAppKeeps() throws Exception {
        String token = register("fast@example.com");
        UUID id = UUID.randomUUID();
        // The phone's clock runs ahead, and the server's own time has microseconds.
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        clock.set(now.plusNanos(456_000));
        JsonNode first = putOk(token, id, body("first", now.plusSeconds(600)));
        assertEquals(now, Instant.parse(first.get("updatedAt").asText()));
        assertEquals("same", putOk(token, id, body("same", now)).get("notes").asText());

        // A row from before times were kept to the millisecond.
        jdbc.update("update hike set client_updated_at = ? where id = ?", java.sql.Timestamp.from(now.plusNanos(456_000)), id);
        clock.advance(10);
        assertEquals("same", putOk(token, id, body("older", now.minusMillis(1))).get("notes").asText());
        assertEquals("equal", putOk(token, id, body("equal", now)).get("notes").asText());
        assertEquals("newer", putOk(token, id, body("newer", now.plusMillis(1))).get("notes").asText());
    }

    @Test
    void putCreatesThenGetReturnsIt() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        JsonNode h = putOk(t, id, body("hello", at(0)));
        assertEquals(1, h.get("revision").asLong());
        assertEquals(id.toString(), h.get("id").asText());
        assertEquals("hello", h.get("notes").asText());
        assertEquals(false, h.get("deleted").asBoolean());
        JsonNode f = feed(t, "?since=0");
        assertEquals(1, f.get("hikes").size());
        assertEquals(1, f.get("next").asLong());
        assertEquals(false, f.get("hasMore").asBoolean());
    }

    @Test
    void planRoundTrips() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.putObject("plan").put("approach", "a-1").put("reversed", true);
        JsonNode h = putOk(t, UUID.randomUUID(), b);
        assertEquals("a-1", h.get("plan").get("approach").asText());
        assertEquals(true, h.get("plan").get("reversed").asBoolean());
    }

    @Test
    void retryIsIdempotent() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("hello", at(0));
        JsonNode first = putOk(t, id, b);
        JsonNode second = putOk(t, id, b);
        // Rule 7: an equal write is applied again, so only the revision may move.
        assertEquals(((ObjectNode) first).without("revision"), ((ObjectNode) second).without("revision"));
        assertEquals(1, jdbc.queryForObject("select count(*) from hike", Integer.class));
    }

    @Test
    void olderWriteLoses() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        putOk(t, id, body("newer", at(0)));
        JsonNode r = putOk(t, id, body("older", at(-60)));
        assertEquals("newer", r.get("notes").asText());
        assertEquals(1, r.get("revision").asLong());
        assertEquals(1, feed(t, "").get("next").asLong());
    }

    @Test
    void futureClockIsClamped() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        putOk(t, id, body("a", Instant.parse("2099-01-01T00:00:00Z")));
        clock.advance(1);
        JsonNode r = putOk(t, id, body("b", at(0)));
        assertEquals("b", r.get("notes").asText());
        assertEquals(2, r.get("revision").asLong());
    }

    @Test
    void deleteIsFinalAndScrubbed() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("secret", at(0));
        b.putObject("plan").put("main", "m-1").put("reversed", false);
        dated(b);
        putOk(t, id, b);
        clock.advance(1);
        ObjectNode del = body("secret", at(0));
        dated(del);
        del.put("deleted", true);
        JsonNode tomb = putOk(t, id, del);
        assertEquals(true, tomb.get("deleted").asBoolean());
        assertEquals("", tomb.get("notes").asText());
        assertEquals("r-1", tomb.get("routeId").asText());
        assertWhenScrubbed(tomb);
        assertEquals(2, tomb.get("revision").asLong());

        clock.advance(1);
        JsonNode again = putOk(t, id, body("again", at(0)));
        assertEquals(true, again.get("deleted").asBoolean());
        assertEquals("", again.get("notes").asText());
        assertEquals(true, again.get("plan").isNull());
        assertEquals(2, again.get("revision").asLong());

        JsonNode f = feed(t, "?since=0");
        assertEquals(1, f.get("hikes").size());
        assertEquals(true, f.get("hikes").get(0).get("deleted").asBoolean());
        assertWhenScrubbed(f.get("hikes").get(0));
        assertEquals(2, f.get("next").asLong());
    }

    @Test
    void staleDeleteStillWins() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("edited", at(0));
        b.putObject("plan").put("main", "m-1").put("reversed", false);
        dated(b);
        putOk(t, id, b);
        ObjectNode del = body("edited", at(-60));
        dated(del);
        del.put("deleted", true);
        JsonNode r = putOk(t, id, del);
        assertEquals(true, r.get("deleted").asBoolean());
        assertEquals("", r.get("notes").asText());
        assertEquals(true, r.get("plan").isNull());
        assertWhenScrubbed(r);
        assertEquals(2, r.get("revision").asLong());
        JsonNode f = feed(t, "?since=1");
        assertEquals(1, f.get("hikes").size());
        assertEquals(true, f.get("hikes").get(0).get("deleted").asBoolean());
        assertWhenScrubbed(f.get("hikes").get(0));
        assertEquals(2, f.get("next").asLong());
    }

    @Test
    void planOmitsAbsentLegsInsteadOfNull() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("n", at(0));
        b.putObject("plan").put("main", "m-1").put("reversed", false);
        JsonNode plan = putOk(t, id, b).get("plan");
        assertEquals("m-1", plan.get("main").asText());
        assertEquals(false, plan.has("approach"));
        assertEquals(false, plan.has("exit"));
        JsonNode fed = feed(t, "").get("hikes").get(0).get("plan");
        assertEquals(false, fed.has("approach"));
        assertEquals(false, fed.has("exit"));
    }

    /** A hike with a date and start/finish times, so a delete has something to scrub. */
    private void dated(ObjectNode b) {
        b.put("date", "2026-07-21");
        b.put("startedAt", at(-7200).toString());
        b.put("finishedAt", at(-3600).toString());
    }

    private static void assertWhenScrubbed(JsonNode tomb) {
        assertEquals(true, tomb.get("date").isNull());
        assertEquals(true, tomb.get("startedAt").isNull());
        assertEquals(true, tomb.get("finishedAt").isNull());
    }

    @Test
    void unknownVisibilityIs400() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.put("visibility", "SECRET");
        putRaw(t, UUID.randomUUID(), b)
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }

    @Test
    void otherUsersIdIs409() throws Exception {
        String a = register("a@example.com");
        String b = register("b@example.com");
        UUID id = UUID.randomUUID();
        putOk(a, id, body("mine", at(0)));
        putRaw(b, id, body("theirs", at(0)))
                .andExpect(status().isConflict())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("This hike id is already in use."));
        assertEquals(0, feed(b, "").get("hikes").size());
        assertEquals("mine", feed(a, "").get("hikes").get(0).get("notes").asText());
    }

    @Test
    void unknownRouteIs400() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.put("routeId", "nope");
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
    }

    @Test
    void retiredRouteIsAccepted() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.put("routeId", "r-old");
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isOk());
    }

    @Test
    void notesOver5000Is400() throws Exception {
        String t = register("a@example.com");
        putRaw(t, UUID.randomUUID(), body("x".repeat(5001), at(0))).andExpect(status().isBadRequest());
        putRaw(t, UUID.randomUUID(), body("x".repeat(5000), at(0))).andExpect(status().isOk());
    }

    @Test
    void finishWithoutStartIs400() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.put("finishedAt", at(-10).toString());
        putRaw(t, UUID.randomUUID(), b)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value(containsString("start")));
    }

    @Test
    void finishBeforeStartIs400() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.put("startedAt", at(-10).toString());
        b.put("finishedAt", at(-20).toString());
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
    }

    @Test
    void dateTomorrowAcceptedDayAfterIs400() throws Exception {
        String t = register("a@example.com");
        LocalDate today = clock.instant().atZone(ZoneId.of("Africa/Johannesburg")).toLocalDate();
        ObjectNode ok = body("n", at(0));
        ok.put("date", today.plusDays(1).toString());
        putRaw(t, UUID.randomUUID(), ok).andExpect(status().isOk());
        ObjectNode bad = body("n", at(0));
        bad.put("date", today.plusDays(2).toString());
        putRaw(t, UUID.randomUUID(), bad).andExpect(status().isBadRequest());
        ObjectNode old = body("n", at(0));
        old.put("date", "1949-12-31");
        putRaw(t, UUID.randomUUID(), old).andExpect(status().isBadRequest());
    }

    @Test
    void planIdOver200Is400() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.putObject("plan").put("exit", "x".repeat(201)).put("reversed", false);
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
    }

    @Test
    void feedPagesWithLimit() throws Exception {
        String t = register("a@example.com");
        for (int i = 0; i < 3; i++) {
            putOk(t, UUID.randomUUID(), body("h" + i, at(i)));
        }
        JsonNode p1 = feed(t, "?since=0&limit=2");
        assertEquals(2, p1.get("hikes").size());
        assertEquals(true, p1.get("hasMore").asBoolean());
        assertEquals(2, p1.get("next").asLong());
        JsonNode p2 = feed(t, "?since=" + p1.get("next").asLong() + "&limit=2");
        assertEquals(1, p2.get("hikes").size());
        assertEquals(false, p2.get("hasMore").asBoolean());
        assertEquals(3, p2.get("next").asLong());
        JsonNode empty = feed(t, "?since=3");
        assertEquals(0, empty.get("hikes").size());
        assertEquals(3, empty.get("next").asLong());
    }

    @Test
    void requiresAuth() throws Exception {
        mvc.perform(put("/api/v1/hikes/" + UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(body("n", at(0)))))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/hikes")).andExpect(status().isUnauthorized());
    }

    @Test
    void hikeWithoutRouteNeedsATitleOrTrack() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.putNull("routeId");
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A hike needs a route, a title or a track."));
        b.put("title", "   ");
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
        b.put("title", "Sunday loop");
        b.put("description", "Misty");
        b.put("hideEnds", true);
        JsonNode h = putOk(t, UUID.randomUUID(), b);
        assertEquals(true, h.get("routeId").isNull());
        assertEquals("Sunday loop", h.get("title").asText());
        assertEquals("Misty", h.get("description").asText());
        assertEquals(true, h.get("hideEnds").asBoolean());
        assertEquals(true, h.get("trackId").isNull());
    }

    @Test
    void trackIdOfSomeoneElsesTrackIs400() throws Exception {
        String a = register("a@example.com");
        register("b@example.com");
        UUID other = jdbc.queryForObject("select id from app_user where email = 'b@example.com'", UUID.class);
        UUID track = UUID.randomUUID();
        jdbc.update("insert into track (id, user_id, name, source, added_at, distance_m, file_bytes,"
                + " client_updated_at, revision, received_at) values (?, ?, 'T', 'IMPORTED', now(), 1, 1, now(), 1, now())",
                track, other);
        ObjectNode b = body("n", at(0));
        b.put("trackId", track.toString());
        putRaw(a, UUID.randomUUID(), b).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("That track is not yours."));
    }

    @Test
    void trackIdNotYetOnServerIsAccepted() throws Exception {
        String t = register("a@example.com");
        UUID track = UUID.randomUUID();
        ObjectNode b = body("n", at(0));
        b.putNull("routeId");
        b.put("trackId", track.toString());
        assertEquals(track.toString(), putOk(t, UUID.randomUUID(), b).get("trackId").asText());
    }

    @Test
    void notesVisibilityIsAlwaysPrivate() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.put("notesVisibility", "PUBLIC");
        assertEquals("PRIVATE", putOk(t, UUID.randomUUID(), b).get("notesVisibility").asText());
        b.remove("notesVisibility");
        assertEquals("PRIVATE", putOk(t, UUID.randomUUID(), b).get("notesVisibility").asText());
    }

    @Test
    void oldClientBodyStillAccepted() throws Exception {
        String t = register("a@example.com");
        JsonNode h = putOk(t, UUID.randomUUID(), body("n", at(0)));
        assertEquals("", h.get("title").asText());
        assertEquals("", h.get("description").asText());
        // The ends of a line are shown unless the hiker says otherwise.
        assertEquals(false, h.get("hideEnds").asBoolean());
    }

    @Test
    void hideEndsIsOffUntilTheHikerTurnsItOnAndThenStaysOn() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.put("title", "Walk");
        assertEquals(false, putOk(t, UUID.randomUUID(), b).get("hideEnds").asBoolean());
        assertEquals("false", jdbc.queryForObject("select column_default from information_schema.columns"
                + " where table_name = 'hike' and column_name = 'hide_ends'", String.class));
        UUID id = UUID.randomUUID();
        b.put("hideEnds", true);
        assertEquals(true, putOk(t, id, b).get("hideEnds").asBoolean());
        // A write that does not say shows nobody ends that were hidden.
        ObjectNode silent = body("n", at(1));
        silent.put("title", "Walk");
        assertEquals(true, putOk(t, id, silent).get("hideEnds").asBoolean());
    }

    /** A hike as an app from before showEndsChosen writes it, and as a newer one does when the switch was not touched. */
    private ObjectNode walk(String notes, int second, boolean hideEnds) {
        ObjectNode b = body(notes, at(second));
        b.put("title", "Walk");
        b.put("hideEnds", hideEnds);
        return b;
    }

    @Test
    void anotherPhonesStaleCopyNeverShowsEndsThatWereHidden() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        // Both phones have the hike with its ends shown. The first hides them.
        ObjectNode shown = walk("n", 0, false);
        shown.putObject("summary").put("line", "whole");
        putOk(t, id, shown);
        ObjectNode hidden = walk("n", 1, true);
        hidden.putObject("summary").put("line", "cut");
        putOk(t, id, hidden);
        // The second has not heard, and sends its whole copy with new notes.
        ObjectNode stale = walk("written on the other phone", 2, false);
        stale.putObject("summary").put("line", "whole");
        JsonNode h = putOk(t, id, stale);
        assertEquals("written on the other phone", h.get("notes").asText());
        assertEquals(true, h.get("hideEnds").asBoolean());
        // Nor does its summary, made with the ends in it, take the place of the one without.
        assertEquals("cut", h.get("summary").get("line").asText());
        assertEquals(true, feed(t, "?since=0").get("hikes").get(0).get("hideEnds").asBoolean());
    }

    @Test
    void hiddenEndsAreShownOnlyWhenTheHikerChoseIt() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        putOk(t, id, walk("n", 0, true));
        assertEquals(true, putOk(t, id, walk("n", 1, false)).get("hideEnds").asBoolean());
        ObjectNode no = walk("n", 2, false);
        no.put("showEndsChosen", false);
        assertEquals(true, putOk(t, id, no).get("hideEnds").asBoolean());
        ObjectNode chosen = walk("n", 3, false);
        chosen.put("showEndsChosen", true);
        chosen.putObject("summary").put("line", "whole");
        JsonNode h = putOk(t, id, chosen);
        assertEquals(false, h.get("hideEnds").asBoolean());
        assertEquals("whole", h.get("summary").get("line").asText());
        // In the newest write, hiding them is taken whatever else is said, and the choice made before counts for that time only.
        ObjectNode both = walk("n", 4, true);
        both.put("showEndsChosen", true);
        assertEquals(true, putOk(t, id, both).get("hideEnds").asBoolean());
        assertEquals(true, putOk(t, id, walk("n", 5, false)).get("hideEnds").asBoolean());
    }

    /** The app measures old hikes again and sends each back as it is stored, with a new summary and the same updatedAt. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void figuresPutRightAreTakenAndLeaveTheEndsAsTheyAre(boolean hideEnds) throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = walk("n", 0, hideEnds);
        b.putObject("summary").put("distanceM", 19000);
        putOk(t, id, b);
        ObjectNode repair = walk("n", 0, hideEnds);
        repair.putObject("summary").put("distanceM", 8300);
        JsonNode h = putOk(t, id, repair);
        assertEquals(8300, h.get("summary").get("distanceM").asInt());
        assertEquals(hideEnds, h.get("hideEnds").asBoolean());
    }

    @Test
    void figuresPutRightFromACopyThatStillShowsTheEndsDoNotShowThem() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        putOk(t, id, walk("n", 0, false));
        ObjectNode hidden = walk("n", 1, true);
        hidden.putObject("summary").put("distanceM", 7600);
        putOk(t, id, hidden);
        // The old copy, and one as old as what is stored.
        for (int second : new int[] {0, 1}) {
            ObjectNode repair = walk("n", second, false);
            repair.putObject("summary").put("distanceM", 8300);
            JsonNode h = putOk(t, id, repair);
            assertEquals(true, h.get("hideEnds").asBoolean());
            assertEquals(7600, h.get("summary").get("distanceM").asInt());
        }
        // Put right again from the copy the answer gave: taken.
        ObjectNode again = walk("n", 1, true);
        again.putObject("summary").put("distanceM", 8300);
        JsonNode h = putOk(t, id, again);
        assertEquals(true, h.get("hideEnds").asBoolean());
        assertEquals(8300, h.get("summary").get("distanceM").asInt());
    }

    @Test
    void deletingAHikeClearsTitleAndDescription() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("n", at(0));
        b.put("title", "Secret");
        b.put("description", "Secret too");
        putOk(t, id, b);
        ObjectNode d = body("n", at(5));
        d.put("deleted", true);
        JsonNode h = putOk(t, id, d);
        assertEquals("", h.get("title").asText());
        assertEquals("", h.get("description").asText());
    }

    @Test
    void oldClientEditKeepsTitleDescriptionHideEndsAndTrack() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        UUID track = UUID.randomUUID();
        ObjectNode b = body("n", at(0));
        b.put("title", "Sunday loop");
        b.put("description", "Misty");
        b.put("hideEnds", true);
        b.put("trackId", track.toString());
        putOk(t, id, b);
        JsonNode h = putOk(t, id, body("edited by an old build", at(5)));
        assertEquals("edited by an old build", h.get("notes").asText());
        assertEquals("Sunday loop", h.get("title").asText());
        assertEquals("Misty", h.get("description").asText());
        assertEquals(true, h.get("hideEnds").asBoolean());
        assertEquals(track.toString(), h.get("trackId").asText());
    }

    private boolean confirmed(UUID id) {
        return jdbc.queryForObject("select share_confirmed from hike where id = ?", Boolean.class, id);
    }

    @Test
    void anAppFromBeforeHandLoggedHikesWereShownConfirmsNothing() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("n", at(0));
        b.put("visibility", "PUBLIC");
        assertEquals(false, putOk(t, id, b).get("shareConfirmed").asBoolean());
        assertEquals(false, confirmed(id));
    }

    @Test
    void theHikersAnswerIsKeptByAnOlderAppUnlessItSharesTheHikeMoreWidely() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("n", at(0));
        b.put("visibility", "FRIENDS");
        b.put("shareConfirmed", true);
        assertEquals(true, putOk(t, id, b).get("shareConfirmed").asBoolean());
        assertEquals(true, feed(t, "?since=0").get("hikes").get(0).get("shareConfirmed").asBoolean());

        ObjectNode old = body("edited", at(1));
        old.put("visibility", "FRIENDS");
        assertEquals(true, putOk(t, id, old).get("shareConfirmed").asBoolean());
        old = body("edited", at(2));
        old.put("visibility", "PRIVATE");
        putOk(t, id, old);
        assertEquals(true, confirmed(id));
        // Told there that nobody would see it, so shared again from there it is nobody's until they choose here.
        old = body("edited", at(3));
        old.put("visibility", "FRIENDS");
        assertEquals(false, putOk(t, id, old).get("shareConfirmed").asBoolean());

        ObjectNode again = body("edited", at(4));
        again.put("visibility", "FRIENDS");
        again.put("shareConfirmed", true);
        putOk(t, id, again);
        old = body("edited", at(5));
        old.put("visibility", "PUBLIC");
        assertEquals(false, putOk(t, id, old).get("shareConfirmed").asBoolean());
    }

    @Test
    void newClientNullTrackIdUnlinks() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("n", at(0));
        b.put("title", "Sunday loop");
        b.put("hideEnds", false);
        b.put("trackId", UUID.randomUUID().toString());
        putOk(t, id, b);
        ObjectNode e = body("n", at(5));
        e.put("title", "Sunday loop");
        e.put("hideEnds", false);
        e.putNull("trackId");
        assertEquals(true, putOk(t, id, e).get("trackId").isNull());
    }
}
