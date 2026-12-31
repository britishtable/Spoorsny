package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;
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
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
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
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class HikeApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    @BeforeEach
    void clean() {
        clock.reset();
        wipe();
        jdbc.update("delete from route where id in ('r-1', 'r-old')");
        jdbc.update("insert into route (id, title, area, updated_at) values ('r-1', 'R1', '{Cape Town}', now())");
        jdbc.update("insert into route (id, title, area, retired_at, updated_at)"
                + " values ('r-old', 'Old', '{Cape Town}', now(), now())");
    }

    @AfterEach
    void wipe() {
        store.unreachable = false;
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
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
        return mvc.perform(put("/api/v2/hikes/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    private JsonNode putOk(String token, UUID id, ObjectNode body) throws Exception {
        String s = putRaw(token, id, body).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    private JsonNode feed(String token, String query) throws Exception {
        String s = mvc.perform(get("/api/v2/hikes" + query).header("Authorization", "Bearer " + token))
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
        mvc.perform(put("/api/v2/hikes/" + UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(body("n", at(0)))))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v2/hikes")).andExpect(status().isUnauthorized());
    }

    @Test
    void aHikeWithNoRouteNeedsATitleOrALine() throws Exception {
        String t = register("a@example.com");
        ObjectNode b = body("n", at(0));
        b.putNull("routeId");
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A hike needs a route, a title or a line."));
        b.put("title", "   ");
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
        // Nothing to remove from a hike that is not there: it is as nameless as the others.
        b.put("lineRemoved", true);
        putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
        b.remove("lineRemoved");
        b.put("title", "Sunday loop");
        b.put("description", "Misty");
        b.put("hideEnds", true);
        JsonNode h = putOk(t, UUID.randomUUID(), b);
        assertEquals(true, h.get("routeId").isNull());
        assertEquals("Sunday loop", h.get("title").asText());
        assertEquals("Misty", h.get("description").asText());
        assertEquals(true, h.get("hideEnds").asBoolean());
        assertEquals(true, h.get("line").isNull());

        UUID nameless = UUID.randomUUID();
        b.put("title", "");
        b.set("line", line(upload(t, UUID.randomUUID())));
        assertEquals(false, putOk(t, nameless, b).get("line").isNull());
        // A later write of it says nothing of the line, and it can lose the line and still be edited.
        b.remove("line");
        putOk(t, nameless, b);
        b.put("lineRemoved", true);
        assertEquals(true, putOk(t, nameless, b).get("line").isNull());
        b.remove("lineRemoved");
        b.put("notes", "edited");
        assertEquals("edited", putOk(t, nameless, b).get("notes").asText());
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
    void aWriteWithoutTitleDescriptionOrHideEndsIsAccepted() throws Exception {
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
    void aWriteWithoutTitleAndDescriptionEmptiesThemAndHiddenEndsStayHidden() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        ObjectNode b = body("n", at(0));
        b.put("title", "Sunday loop");
        b.put("description", "Misty");
        b.put("hideEnds", true);
        putOk(t, id, b);
        JsonNode h = putOk(t, id, body("edited", at(5)));
        assertEquals("edited", h.get("notes").asText());
        assertEquals("", h.get("title").asText());
        assertEquals("", h.get("description").asText());
        assertEquals(true, h.get("hideEnds").asBoolean());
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

    // The line and its figures

    private UUID me(String token) throws Exception {
        String s = mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + token)).andReturn().getResponse().getContentAsString();
        return UUID.fromString(json.readTree(s).get("id").asText());
    }

    /** Puts a line's file of 1,234 bytes in storage; returns its id. */
    private UUID upload(String token, UUID fileId) throws Exception {
        store.put(key(token, fileId), 1234, clock.instant());
        return fileId;
    }

    private String key(String token, UUID fileId) throws Exception {
        return "tracks/" + me(token) + "/" + fileId + ".json.gz";
    }

    /** 3 km due east, recorded from 08:00 to 10:00. */
    private ObjectNode line(UUID fileId) {
        return line(fileId, -33.95);
    }

    private ObjectNode line(UUID fileId, double lat) {
        ObjectNode n = json.createObjectNode();
        n.put("fileId", fileId.toString()).put("source", "RECORDED");
        n.put("startedAt", "2026-07-14T06:00:00Z").put("endedAt", "2026-07-14T08:00:00Z");
        n.putArray("bbox").add(18.40).add(lat).add(18.43).add(lat);
        ArrayNode segment = n.putArray("line").addArray();
        segment.addArray().add(18.40).add(lat);
        segment.addArray().add(18.43).add(lat);
        return n;
    }

    private static ObjectNode figures(ObjectNode body, double distanceM, Integer mark) {
        return body.put("distanceM", distanceM).put("ascentM", 120).put("movingS", 3000).put("figuresMark", mark);
    }

    private ObjectNode titled(String title, long second) {
        return body("n", at(second)).put("title", title).put("hideEnds", false);
    }

    private Map<String, Object> stored(UUID hike) {
        return jdbc.queryForMap("select ST_AsText(line) as line, file_id, start_zone_id, end_zone_id, distance_m, ascent_m, moving_s, figures_mark"
                + " from hike where id = ?", hike);
    }

    @Test
    void aHikeIsSavedWithItsLineOnceTheFileIsThere() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        UUID file = upload(t, UUID.randomUUID());
        ObjectNode b = figures(titled("Walk", 0), 3012.5, 205);
        b.set("line", line(file));
        JsonNode put = putOk(t, id, b);
        for (JsonNode h : new JsonNode[] {put, feed(t, "").get("hikes").get(0)}) {
            JsonNode line = h.get("line");
            assertEquals(file.toString(), line.get("fileId").asText());
            assertEquals(1234, line.get("fileBytes").asLong());
            assertEquals("RECORDED", line.get("source").asText());
            assertEquals("2026-07-14T06:00:00Z", line.get("startedAt").asText());
            assertEquals("2026-07-14T08:00:00Z", line.get("endedAt").asText());
            assertEquals("[[[18.4,-33.95],[18.43,-33.95]]]", line.get("line").toString());
            assertEquals("[18.4,-33.95,18.43,-33.95]", line.get("bbox").toString());
            assertEquals(3012.5, h.get("distanceM").asDouble());
            assertEquals(120, h.get("ascentM").asInt());
            assertEquals(3000, h.get("movingS").asInt());
            assertEquals(205, h.get("figuresMark").asInt());
        }
        assertThat(stored(id).values()).doesNotContainNull();
    }

    @Test
    void aLineWhoseFileIsNotThereIsNotTaken() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        UUID file = UUID.randomUUID();
        ObjectNode b = figures(titled("Walk", 0), 3000, 205);
        b.set("line", line(file));
        JsonNode h = putOk(t, id, b);
        assertEquals("Walk", h.get("title").asText());
        assertEquals(3000, h.get("distanceM").asDouble());
        assertEquals(true, h.get("line").isNull());
        upload(t, file);
        assertEquals(1234, putOk(t, id, b).get("line").get("fileBytes").asLong());

        // Another whose file has not come leaves the one it has, and that one's figures.
        ObjectNode other = figures(titled("Renamed", 1), 9000, 305);
        other.set("line", line(UUID.randomUUID()));
        h = putOk(t, id, other);
        assertEquals("Renamed", h.get("title").asText());
        assertEquals(file.toString(), h.get("line").get("fileId").asText());
        assertEquals(3000, h.get("distanceM").asDouble());
        assertThat(store.keys()).contains(key(t, file));
    }

    @Test
    void aFileTooLargeIsDeletedAndTheHikeIsSavedWithoutIt() throws Exception {
        String t = register("a@example.com");
        UUID file = UUID.randomUUID();
        store.put(key(t, file), 5_000_001, clock.instant());
        ObjectNode b = titled("Walk", 0);
        b.set("line", line(file));
        assertEquals(true, putOk(t, UUID.randomUUID(), b).get("line").isNull());
        assertThat(store.keys()).isEmpty();
    }

    @Test
    void aWriteThatSaysNothingOfTheLineKeepsIt() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        UUID file = upload(t, UUID.randomUUID());
        for (Integer mark : new Integer[] {null, 205}) {
            ObjectNode b = figures(titled("Walk", 0), 3000, mark);
            b.set("line", line(file));
            putOk(t, id, b);
            Map<String, Object> before = stored(id);
            JsonNode h = putOk(t, id, titled("Renamed", 0));
            assertEquals("Renamed", h.get("title").asText());
            assertEquals(file.toString(), h.get("line").get("fileId").asText());
            assertEquals(before, stored(id));
        }
        assertThat(store.keys()).contains(key(t, file));
    }

    @Test
    void lineRemovedTakesTheLineAndItsFile() throws Exception {
        String t = register("a@example.com");
        UUID id = withLine(t, "Walk", 205);
        assertThat(store.keys()).hasSize(1);
        JsonNode h = putOk(t, id, titled("Walk", 1).put("lineRemoved", true));
        assertEquals(true, h.get("line").isNull());
        // What the page shows does not go blank. It is no longer known to be of any line.
        assertEquals(3000, h.get("distanceM").asDouble());
        assertEquals(true, h.get("figuresMark").isNull());
        assertThat(stored(id)).containsEntry("line", null).containsEntry("file_id", null)
                .containsEntry("start_zone_id", null).containsEntry("end_zone_id", null);
        assertThat(store.keys()).isEmpty();
    }

    /** A hike with a line of 3,000 m, written now. */
    private UUID withLine(String t, String title, Integer mark) throws Exception {
        UUID id = UUID.randomUUID();
        ObjectNode b = figures(titled(title, 0), 3000, mark);
        b.set("line", line(upload(t, UUID.randomUUID())));
        assertEquals(false, putOk(t, id, b).get("line").isNull());
        return id;
    }

    @Test
    void lineRemovedIsTakenEvenFromAnOlderWrite() throws Exception {
        String t = register("a@example.com");
        UUID id = withLine(t, "Newer", 205);
        long before = feed(t, "").get("next").asLong();
        JsonNode h = putOk(t, id, figures(titled("Older", -60), 1, 900).put("lineRemoved", true));
        assertEquals(true, h.get("line").isNull());
        assertEquals("Newer", h.get("title").asText());
        assertEquals(3000, h.get("distanceM").asDouble());
        assertEquals(at(0).truncatedTo(java.time.temporal.ChronoUnit.MILLIS), Instant.parse(h.get("updatedAt").asText()));
        assertThat(h.get("revision").asLong()).isGreaterThan(before);
        assertThat(store.keys()).isEmpty();
        // Said again, it changes nothing.
        assertEquals(h, putOk(t, id, titled("Older", -60).put("lineRemoved", true)));
    }

    @Test
    void deletingAHikeTakesItsLineAndItsFile() throws Exception {
        String t = register("a@example.com");
        UUID id = withLine(t, "Walk", 205);
        // Older than the hike, and with the line it had: a delete all the same.
        ObjectNode del = figures(titled("Walk", -60), 3000, 205).put("deleted", true);
        del.set("line", line(UUID.fromString(stored(id).get("file_id").toString())));
        JsonNode h = putOk(t, id, del);
        assertEquals(true, h.get("deleted").asBoolean());
        assertEquals(true, h.get("line").isNull());
        assertThat(stored(id).values()).containsOnlyNulls();
        assertThat(store.keys()).isEmpty();
        assertEquals(0, jdbc.queryForObject("select count(*) from hide_zone where anchor is not null", Integer.class));
    }

    @Test
    void anotherFileInPlaceOfTheFirstBringsItsOwnFigures() throws Exception {
        String t = register("a@example.com");
        UUID id = withLine(t, "Walk", 205);
        UUID second = upload(t, UUID.randomUUID());
        ObjectNode b = figures(titled("Walk", 1), 4000, 100);
        b.set("line", line(second));
        JsonNode h = putOk(t, id, b);
        assertEquals(second.toString(), h.get("line").get("fileId").asText());
        assertEquals(4000, h.get("distanceM").asDouble());
        assertEquals(100, h.get("figuresMark").asInt());
        assertThat(store.keys()).containsExactly(key(t, second));
    }

    @Test
    void figuresWithALesserMarkDoNotReplaceBetterOnes() throws Exception {
        String t = register("a@example.com");
        UUID id = withLine(t, "Walk", 205);
        for (Integer mark : new Integer[] {204, null}) {
            JsonNode h = putOk(t, id, figures(titled("Renamed", 1), 9999, mark).put("ascentM", 1).put("movingS", 1));
            assertEquals("Renamed", h.get("title").asText());
            assertEquals(3000, h.get("distanceM").asDouble());
            assertEquals(120, h.get("ascentM").asInt());
            assertEquals(3000, h.get("movingS").asInt());
            assertEquals(205, h.get("figuresMark").asInt());
        }
        // One as good is taken, and all of it.
        ObjectNode same = figures(titled("Renamed", 1), 3100, 205);
        same.putNull("ascentM");
        JsonNode h = putOk(t, id, same);
        assertEquals(3100, h.get("distanceM").asDouble());
        assertEquals(true, h.get("ascentM").isNull());
    }

    @Test
    void anOlderWriteWithAGreaterMarkGivesOnlyItsFigures() throws Exception {
        String t = register("a@example.com");
        UUID id = withLine(t, "Newer", 205);
        long before = feed(t, "").get("next").asLong();
        Object file = stored(id).get("file_id");
        ObjectNode better = figures(titled("Older", -60), 3050, 305);
        better.putObject("summary").put("version", 1);
        JsonNode h = putOk(t, id, better);
        assertEquals("Newer", h.get("title").asText());
        assertEquals(true, h.get("summary").isNull());
        assertEquals(3050, h.get("distanceM").asDouble());
        assertEquals(305, h.get("figuresMark").asInt());
        assertEquals(file.toString(), h.get("line").get("fileId").asText());
        assertEquals(at(0).truncatedTo(java.time.temporal.ChronoUnit.MILLIS), Instant.parse(h.get("updatedAt").asText()));
        assertThat(h.get("revision").asLong()).isGreaterThan(before);
        // One no better changes nothing, and nor does one measured on another line.
        assertEquals(h, putOk(t, id, figures(titled("Older", -60), 1, 305)));
        ObjectNode another = figures(titled("Older", -60), 1, 900);
        another.set("line", line(upload(t, UUID.randomUUID())));
        assertEquals(h, putOk(t, id, another));
    }

    @Test
    void twoLiveHikesCannotHaveOneFile() throws Exception {
        String t = register("a@example.com");
        UUID first = withLine(t, "First", 205);
        UUID file = (UUID) stored(first).get("file_id");
        ObjectNode b = titled("Second", 0);
        b.set("line", line(file));
        UUID second = UUID.randomUUID();
        putRaw(t, second, b).andExpect(status().isConflict()).andExpect(jsonPath("$.detail").value("Another hike has that line."));
        assertEquals(1, feed(t, "").get("hikes").size());
        // Free again once the first is deleted, if it is sent again.
        putOk(t, first, titled("First", 1).put("deleted", true));
        upload(t, file);
        assertEquals(file.toString(), putOk(t, second, b).get("line").get("fileId").asText());
    }

    /** The hike the app makes for a recording nobody wrote a hike for: it has the recording's id. */
    private UUID madeFor(String t, String notes) throws Exception {
        UUID file = upload(t, UUID.randomUUID());
        ObjectNode b = figures(titled("Hike 14 Jul 2026", -60), 3000, 205).put("notes", notes);
        b.set("line", line(file));
        assertEquals(file.toString(), putOk(t, file, b).get("line").get("fileId").asText());
        return file;
    }

    @Test
    void aHikersOwnHikeTakesTheLineFromTheOneMadeForItsRecording() throws Exception {
        String t = register("a@example.com");
        for (String notes : new String[] {"", "Misty"}) {
            UUID made = madeFor(t, notes);
            long before = feed(t, "").get("next").asLong();
            UUID own = UUID.randomUUID();
            ObjectNode b = titled("My walk", 0);
            b.set("line", line(made));
            assertEquals(made.toString(), putOk(t, own, b).get("line").get("fileId").asText());

            JsonNode told = feed(t, "?since=" + before).get("hikes");
            assertEquals(2, told.size());
            JsonNode was = told.get(0).get("id").asText().equals(made.toString()) ? told.get(0) : told.get(1);
            assertEquals(made.toString(), was.get("id").asText());
            assertEquals(false, was.get("deleted").asBoolean());
            assertEquals("Hike 14 Jul 2026", was.get("title").asText());
            assertEquals(notes, was.get("notes").asText());
            assertEquals(true, was.get("line").isNull());
            assertThat(stored(made)).containsEntry("line", null).containsEntry("start_zone_id", null);
            assertThat(stored(own).get("start_zone_id")).isNotNull();
            assertThat(store.keys()).contains(key(t, made));

            // Its phone may send it again with the line, which stays where it is.
            ObjectNode again = titled("Hike 14 Jul 2026", 1).put("notes", notes);
            again.set("line", line(made));
            assertEquals(true, putOk(t, made, again).get("line").isNull());
            assertEquals(made, stored(own).get("file_id"));
        }
    }

    /** Every recording saved in the app is a hike with its file's id, and may have only a name of the hiker's own. */
    @Test
    void aRecordingTheHikerNamedIsNeverDeletedWhenAnotherHikeTakesItsLine() throws Exception {
        String t = register("a@example.com");
        UUID named = upload(t, UUID.randomUUID());
        ObjectNode b = figures(titled("Up Skeleton Gorge with Dad", -60), 3000, 205).put("notes", "").put("date", "2026-07-14");
        b.set("line", line(named));
        JsonNode before = putOk(t, named, b);
        ObjectNode other = titled("My walk", 0);
        other.set("line", line(named));
        UUID own = UUID.randomUUID();
        assertEquals(named.toString(), putOk(t, own, other).get("line").get("fileId").asText());

        JsonNode kept = feed(t, "?since=" + before.get("revision").asLong()).get("hikes").get(0);
        assertEquals(named.toString(), kept.get("id").asText());
        // All as it was but the line, and the mark of figures that are no longer known to be of any.
        ObjectNode expected = before.deepCopy();
        expected.putNull("line").putNull("figuresMark").set("revision", kept.get("revision"));
        assertEquals(expected, kept);
        assertThat(stored(named)).containsEntry("file_id", null).containsEntry("line", null).containsEntry("start_zone_id", null)
                .containsEntry("end_zone_id", null).containsEntry("distance_m", 3000.0);
        assertThat(store.keys()).contains(key(t, named));
    }

    @Test
    void aHikeWhoseLineAnotherTakesLosesTheTicksOfThatLine() throws Exception {
        String t = register("a@example.com");
        jdbc.update("insert into landmark (id, region, name, kind, location, updated_at)"
                + " values ('r/peak', 'r', 'Peak', 'peak', 'POINT(18.41 -33.95)', now())");
        UUID file = upload(t, UUID.randomUUID());
        String visits = "select revision from visit where hike_id = ? and deleted_at is ";
        UUID own = UUID.randomUUID();
        ObjectNode b = titled("Walk", 0).put("notes", "").put("startedAt", at(-7200).toString()).put("finishedAt", at(-60).toString());
        b.set("line", line(file));
        putOk(t, file, b);
        assertThat(jdbc.queryForList(visits + "null", Long.class, file)).containsExactly(1L);
        putOk(t, own, b);
        // Told of, so that the phone that has the tick drops it; and once only is the place ticked.
        assertThat(jdbc.queryForList(visits + "null", Long.class, file)).isEmpty();
        assertThat(jdbc.queryForList(visits + "not null", Long.class, file)).containsExactly(2L);
        assertThat(jdbc.queryForList(visits + "null", Long.class, own)).containsExactly(3L);
        assertEquals(1, jdbc.queryForObject("select count(*) from hike where id = ? and deleted_at is null", Integer.class, file));
    }

    @Test
    void aFileOfSomeoneElsesIsNotTaken() throws Exception {
        String a = register("a@example.com");
        String b = register("b@example.com");
        UUID theirs = upload(b, UUID.randomUUID());
        ObjectNode w = titled("Walk", 0);
        w.set("line", line(theirs));
        UUID id = UUID.randomUUID();
        assertEquals(true, putOk(a, id, w).get("line").isNull());
        assertThat(stored(id)).containsEntry("file_id", null).containsEntry("line", null);
        assertThat(store.keys()).containsExactly(key(b, theirs));
    }

    @Test
    void anOlderWriteGivesItsLineToAHikeThatHasNone() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        JsonNode newer = putOk(t, id, figures(titled("Newer", 0), 2900, 305));
        UUID file = UUID.randomUUID();
        ObjectNode older = figures(titled("Older", -60), 3000, 205);
        older.putObject("summary").put("version", 1);
        older.set("line", line(file));
        assertEquals(newer, putOk(t, id, older));

        upload(t, file);
        JsonNode h = putOk(t, id, older);
        assertEquals(file.toString(), h.get("line").get("fileId").asText());
        assertEquals(1234, h.get("line").get("fileBytes").asLong());
        assertEquals(3000, h.get("distanceM").asDouble());
        assertEquals(205, h.get("figuresMark").asInt());
        assertEquals("Newer", h.get("title").asText());
        assertEquals(true, h.get("summary").isNull());
        assertEquals(newer.get("updatedAt"), h.get("updatedAt"));
        assertThat(h.get("revision").asLong()).isGreaterThan(newer.get("revision").asLong());
        assertThat(stored(id).values()).doesNotContainNull();
        // Said again, it changes nothing.
        assertEquals(h, putOk(t, id, older));

        // A line that another hike has stays there, and the older write is answered as any other is.
        UUID second = UUID.randomUUID();
        JsonNode without = putOk(t, second, figures(titled("Second", 0), 2000, 305));
        assertEquals(without, putOk(t, second, older));
        assertEquals(file, stored(id).get("file_id"));
    }

    /** The hike's line as a friend is sent it, from its first longitude to its last. */
    private double[] seenBy(String friend, UUID hike) throws Exception {
        JsonNode line = json.readTree(mvc.perform(get("/api/v1/hikes/" + hike + "/shared").header("Authorization", "Bearer " + friend))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("line");
        JsonNode last = line.get(line.size() - 1);
        return new double[] {line.get(0).get(0).get(0).asDouble(), last.get(last.size() - 1).get(0).asDouble()};
    }

    /** A finished hike that friends see, with its ends hidden or not. */
    private ObjectNode friends(String title, long second, boolean hideEnds) {
        return titled(title, second).put("hideEnds", hideEnds).put("visibility", "FRIENDS")
                .put("startedAt", at(-7200).toString()).put("finishedAt", at(-3600).toString());
    }

    @Test
    void anOlderWriteThatGivesTheLineAlsoHidesItsEnds() throws Exception {
        String t = register("a@example.com");
        String friend = register("b@example.com");
        jdbc.update("update app_user set email_verified = true");
        new ShareFixtures(jdbc).befriend(me(t), me(friend));
        for (boolean asked : new boolean[] {true, false}) {
            UUID id = UUID.randomUUID();
            putOk(t, id, friends("Newer", 0, false));
            ObjectNode older = friends("Older", -60, asked);
            older.set("line", line(upload(t, UUID.randomUUID())));
            JsonNode h = putOk(t, id, older);
            assertEquals("Newer", h.get("title").asText());
            assertEquals(false, h.get("line").isNull());
            assertEquals(asked, h.get("hideEnds").asBoolean());
            double[] seen = seenBy(friend, id);
            if (asked) {
                assertThat(seen[0]).isGreaterThan(18.401);
                assertThat(seen[1]).isLessThan(18.429);
            } else {
                assertThat(seen).containsExactly(18.40, 18.43);
            }
        }
    }

    @Test
    void anOlderWriteThatGivesTheLineNeverShowsEndsThatAreHidden() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        putOk(t, id, friends("Newer", 0, true));
        // Not even one in which the hiker chose it: the later edit is the one that counts.
        ObjectNode older = friends("Older", -60, false).put("showEndsChosen", true);
        older.set("line", line(upload(t, UUID.randomUUID())));
        JsonNode h = putOk(t, id, older);
        assertEquals(false, h.get("line").isNull());
        assertEquals(true, h.get("hideEnds").asBoolean());
    }

    /** Hiding comes only with the line it is for. */
    @Test
    void anOlderWriteWhoseLineIsNotTakenHidesNothing() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        JsonNode newer = putOk(t, id, friends("Newer", 0, false));
        ObjectNode older = friends("Older", -60, true);
        older.set("line", line(UUID.randomUUID()));
        assertEquals(newer, putOk(t, id, older));
    }

    @Test
    void anOlderWriteThatGivesALineWithNoFiguresClearsTheStoredOnes() throws Exception {
        String t = register("a@example.com");
        UUID id = UUID.randomUUID();
        putOk(t, id, figures(titled("Newer", 0), 2900, 305));
        ObjectNode older = titled("Older", -60);
        older.set("line", line(upload(t, UUID.randomUUID())));
        JsonNode h = putOk(t, id, older);
        assertEquals(false, h.get("line").isNull());
        for (String figure : new String[] {"distanceM", "ascentM", "movingS", "figuresMark"}) {
            assertEquals(true, h.get(figure).isNull(), figure);
        }
    }

    @Test
    void anOlderWriteTakesTheLineFromTheHikeMadeForItsRecording() throws Exception {
        String t = register("a@example.com");
        UUID made = madeFor(t, "");
        UUID own = UUID.randomUUID();
        putOk(t, own, titled("My walk", 0));
        ObjectNode older = figures(titled("Older", -60), 3000, 205);
        older.set("line", line(made));
        JsonNode h = putOk(t, own, older);
        assertEquals("My walk", h.get("title").asText());
        assertEquals(made.toString(), h.get("line").get("fileId").asText());
        assertThat(stored(made)).containsEntry("file_id", null).containsEntry("line", null);
        assertEquals(1, jdbc.queryForObject("select count(*) from hike where id = ? and title = 'Hike 14 Jul 2026' and deleted_at is null", Integer.class, made));
        assertThat(store.keys()).contains(key(t, made));
    }

    /** As a newer write of it is: answered with the hike as it is, and the line stays with the hiker's own. */
    @Test
    void anOlderWriteOfTheMadeHikeDoesNotTakeTheLineBack() throws Exception {
        String t = register("a@example.com");
        UUID made = madeFor(t, "Misty");
        UUID own = UUID.randomUUID();
        ObjectNode b = titled("My walk", 0);
        b.set("line", line(made));
        putOk(t, own, b);
        ObjectNode older = titled("Hike 14 Jul 2026", -120).put("notes", "Older");
        older.set("line", line(made));
        JsonNode h = putOk(t, made, older);
        assertEquals("Misty", h.get("notes").asText());
        assertEquals(true, h.get("line").isNull());
        assertEquals(made, stored(own).get("file_id"));
    }

    @Test
    void aNewLineDoesNotKeepTheFiguresOfTheLastOne() throws Exception {
        String t = register("a@example.com");
        // Better marks, but not of this line.
        UUID id = UUID.randomUUID();
        putOk(t, id, figures(titled("Walk", 0), 2900, 305));
        ObjectNode b = figures(titled("Walk", 1), 3000, 205);
        b.set("line", line(upload(t, UUID.randomUUID())));
        JsonNode h = putOk(t, id, b);
        assertEquals(3000, h.get("distanceM").asDouble());
        assertEquals(205, h.get("figuresMark").asInt());

        // With none of its own, it has none: in place of another line, and where there was no line.
        UUID bare = UUID.randomUUID();
        putOk(t, bare, figures(titled("Walk", 0), 2900, 305));
        for (UUID hike : new UUID[] {id, bare}) {
            ObjectNode silent = titled("Walk", 2);
            silent.set("line", line(upload(t, UUID.randomUUID())));
            h = putOk(t, hike, silent);
            assertEquals(false, h.get("line").isNull());
            for (String figure : new String[] {"distanceM", "ascentM", "movingS", "figuresMark"}) {
                assertEquals(true, h.get(figure).isNull(), figure);
            }
        }
    }

    @Test
    void aHikeTakesTheFileOfARouteAndTheRouteIsGone() throws Exception {
        String t = register("a@example.com");
        UUID route = upload(t, UUID.randomUUID());
        ObjectNode r = json.createObjectNode();
        r.put("name", "To follow").put("source", "IMPORTED").put("addedAt", at(0).toString()).put("distanceM", 3000)
                .put("updatedAt", at(0).toString()).put("deleted", false);
        r.set("line", line(route).get("line"));
        mvc.perform(put("/api/v2/routes/" + route).header("Authorization", "Bearer " + t)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(r))).andExpect(status().isOk());

        ObjectNode b = titled("Walked it", 0);
        b.set("line", line(route));
        UUID hike = UUID.randomUUID();
        assertEquals(route.toString(), putOk(t, hike, b).get("line").get("fileId").asText());

        JsonNode changes = json.readTree(mvc.perform(get("/api/v2/routes?since=1").header("Authorization", "Bearer " + t))
                .andReturn().getResponse().getContentAsString());
        JsonNode gone = changes.get("routes").get(0);
        assertEquals(route.toString(), gone.get("id").asText());
        assertEquals(true, gone.get("deleted").asBoolean());
        assertEquals("", gone.get("name").asText());
        assertEquals(true, gone.get("line").isNull());
        assertEquals(2, gone.get("revision").asLong());
        assertThat(store.keys()).containsExactly(key(t, route));
        // The hike has it now, and it goes with the hike.
        putOk(t, hike, titled("Walked it", 1).put("deleted", true));
        assertThat(store.keys()).isEmpty();
    }

    @Test
    void aHikeIsSavedWhenStorageCannotBeAsked() throws Exception {
        String t = register("a@example.com");
        UUID id = withLine(t, "Walk", 205);
        ObjectNode b = titled("Renamed", 1);
        b.set("line", line((UUID) stored(id).get("file_id")));
        store.unreachable = true;
        JsonNode h = putOk(t, id, b);
        assertEquals("Renamed", h.get("title").asText());
        assertEquals(false, h.get("line").isNull());
    }

    @Test
    void aWriteWithTheFileTheHikeHasDoesNotAskStorage() throws Exception {
        String t = register("a@example.com");
        UUID id = withLine(t, "Walk", 205);
        ObjectNode b = titled("Renamed", 1);
        b.set("line", line((UUID) stored(id).get("file_id"), -33.96));
        store.unreachable = true;
        JsonNode h = putOk(t, id, b);
        assertEquals("Renamed", h.get("title").asText());
        assertEquals("[[[18.4,-33.96],[18.43,-33.96]]]", h.get("line").get("line").toString());
        assertEquals(1234, h.get("line").get("fileBytes").asLong());
        assertEquals(3000, h.get("distanceM").asDouble());
    }

    @Test
    void aLineOrFiguresOutOfRangeAre400() throws Exception {
        String t = register("a@example.com");
        UUID file = upload(t, UUID.randomUUID());
        for (String[] bad : new String[][] {{"distanceM", "5000001"}, {"distanceM", "-1"}, {"ascentM", "100001"}, {"movingS", "2592001"},
                {"figuresMark", "10001"}, {"figuresMark", "-1"}}) {
            ObjectNode b = titled("Walk", 0);
            b.set(bad[0], json.readTree(bad[1]));
            putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
        }
        ArrayNode tooMany = json.createArrayNode();
        for (int i = 0; i < 2001; i++) {
            tooMany.addArray().add(18 + i * 1e-5).add(-33.9);
        }
        for (String[] bad : new String[][] {{"fileId", "null"}, {"source", "null"}, {"source", "\"DRAWN\""}, {"endedAt", "\"2026-07-14T05:00:00Z\""},
                {"bbox", "[1,2,3]"}, {"bbox", "[1,2,3,null]"}, {"line", "[[[18.4,-33.9]]]"}, {"line", "[[[18.4,-33.9],null]]"},
                {"line", "[[[18.4,-33.9],[181,0]]]"}, {"line", "[" + tooMany + "]"}}) {
            ObjectNode b = titled("Walk", 0);
            ObjectNode line = line(file);
            line.set(bad[0], json.readTree(bad[1]));
            b.set("line", line);
            putRaw(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
        }
        ObjectNode both = titled("Walk", 0).put("lineRemoved", true);
        both.set("line", line(file));
        putRaw(t, UUID.randomUUID(), both).andExpect(status().isBadRequest());
        assertEquals(0, feed(t, "").get("hikes").size());
    }
}
