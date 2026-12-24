package za.kaapspoor.server.visit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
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
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class VisitApiTest {

    static final String A = "a@example.com";
    static final String B = "b@example.com";
    static final String HUT = "cape-town/the-hut";
    static final String PEAK = "cape-town/the-peak";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    PhotoFixtures f;
    VisitFixtures v;

    @BeforeEach
    void clean() {
        clock.reset();
        wipe();
        f = new PhotoFixtures(mvc, json, jdbc, store);
        v = new VisitFixtures(mvc, json, jdbc, store);
        v.landmark(HUT, "hut", 0, 0);
        v.landmark(PEAK, "peak", 500, 500);
    }

    @AfterEach
    void tidy() {
        wipe();
    }

    private void wipe() {
        store.failing = false;
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private Instant at(long secondsFromNow) {
        return clock.instant().plusSeconds(secondsFromNow);
    }

    @Test
    void tickByHandStoresItWithRevisionOne() throws Exception {
        String t = f.registerUnverified(A); // an unverified account may tick: nobody else sees it
        UUID id = UUID.randomUUID();

        JsonNode got = v.putVisitOk(t, id, v.visitBody(HUT, "2019-07-14", at(0)));

        assertEquals(id.toString(), got.get("id").asText());
        assertEquals(HUT, got.get("landmarkId").asText());
        assertTrue(got.get("hikeId").isNull());
        assertEquals("2019-07-14", got.get("visitedOn").asText());
        assertEquals("Windy at the top", got.get("description").asText());
        assertEquals("FRIENDS", got.get("visibility").asText());
        assertFalse(got.get("deleted").asBoolean());
        assertEquals(1, got.get("revision").asLong());
        assertEquals(1, jdbc.queryForObject("select count(*) from visit where user_id = ?", Integer.class, f.userId(A)));
    }

    @Test
    void eachDatePrecisionRoundTrips() throws Exception {
        String t = f.register(A);
        UUID id = UUID.randomUUID();
        long n = 0;
        for (String date : new String[] {"2019", "2019-07", "2019-07-14"}) {
            assertEquals(date, v.putVisitOk(t, id, v.visitBody(HUT, date, at(n++))).get("visitedOn").asText());
        }
        assertTrue(v.putVisitOk(t, id, v.visitBody(HUT, null, at(n))).get("visitedOn").isNull());
        // This month and today are not in the future.
        LocalDate today = clock.instant().atZone(ZoneId.of("Africa/Johannesburg")).toLocalDate();
        assertEquals(today.toString(),
                v.putVisitOk(t, id, v.visitBody(HUT, today.toString(), at(n + 1))).get("visitedOn").asText());
        String month = today.toString().substring(0, 7);
        assertEquals(month, v.putVisitOk(t, id, v.visitBody(HUT, month, at(n + 2))).get("visitedOn").asText());
    }

    @Test
    void badDatesAre400() throws Exception {
        String t = f.register(A);
        String shape = "A date is a year, a month and year, or a full date.";
        for (String bad : new String[] {"2019-13", "19", "2019-02-30", "2019-7-4", "July 2019", ""}) {
            v.putVisit(t, UUID.randomUUID(), v.visitBody(HUT, bad, at(0)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value(shape));
        }
        LocalDate today = clock.instant().atZone(ZoneId.of("Africa/Johannesburg")).toLocalDate();
        String wrong = "That date can't be right.";
        for (String bad : new String[] {today.plusDays(1).toString(), today.plusMonths(1).toString().substring(0, 7),
                String.valueOf(today.getYear() + 1), "1850", "1899-12-31"}) {
            v.putVisit(t, UUID.randomUUID(), v.visitBody(HUT, bad, at(0)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value(wrong));
        }
        assertEquals(0, jdbc.queryForObject("select count(*) from visit", Integer.class));
    }

    @Test
    void unknownAndRetiredLandmarksAre400() throws Exception {
        String t = f.register(A);
        v.putVisit(t, UUID.randomUUID(), v.visitBody("cape-town/no-such-place", null, at(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("We don't know that place."));
        v.retire(PEAK);
        v.putVisit(t, UUID.randomUUID(), v.visitBody(PEAK, null, at(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("We don't know that place."));
        // A trailhead is never tickable, even if a row for one reached the table.
        v.landmark("cape-town/the-car-park", "trailhead", 900, 0);
        v.putVisit(t, UUID.randomUUID(), v.visitBody("cape-town/the-car-park", null, at(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("We don't know that place."));
    }

    @Test
    void aVisitOfALandmarkRetiredLaterCanStillBeEditedAndRemoved() throws Exception {
        String t = f.register(A);
        UUID id = v.tick(t, PEAK, "FRIENDS", at(0));
        v.retire(PEAK);
        assertEquals("2020", v.putVisitOk(t, id, v.visitBody(PEAK, "2020", at(1))).get("visitedOn").asText());
        assertTrue(v.untick(t, id, PEAK, at(2)).get("deleted").asBoolean());
    }

    @Test
    void secondVisitOfTheSameLandmarkIs409() throws Exception {
        String t = f.register(A);
        UUID first = v.tick(t, HUT, "FRIENDS", at(0));
        v.putVisit(t, UUID.randomUUID(), v.visitBody(HUT, null, at(1)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("You've already ticked this place."));
        // Someone else may tick the same place.
        v.tick(f.register(B), HUT, "FRIENDS", at(1));

        v.untick(t, first, HUT, at(2));
        UUID again = UUID.randomUUID();
        assertFalse(v.putVisitOk(t, again, v.visitBody(HUT, null, at(3))).get("deleted").asBoolean());
    }

    @Test
    void olderWriteLoses() throws Exception {
        String t = f.register(A);
        UUID id = UUID.randomUUID();
        v.putVisitOk(t, id, v.visitBody(HUT, "2020", at(0)));
        ObjectNode older = v.visitBody(HUT, "2010", at(-60));
        older.put("description", "An older edit");

        JsonNode got = v.putVisitOk(t, id, older);

        assertEquals("2020", got.get("visitedOn").asText());
        assertEquals("Windy at the top", got.get("description").asText());
        assertEquals(1, got.get("revision").asLong());
    }

    @Test
    void tombstoneIsFinal() throws Exception {
        String t = f.register(A);
        UUID id = UUID.randomUUID();
        v.putVisitOk(t, id, v.visitBody(HUT, "2020", at(0)));

        // A delete wins even when it is older than the stored edit.
        JsonNode gone = v.untick(t, id, HUT, at(-60));
        assertTrue(gone.get("deleted").asBoolean());
        assertEquals(2, gone.get("revision").asLong());
        // It is scrubbed: what was said and when goes.
        assertEquals("", gone.get("description").asText());
        assertTrue(gone.get("visitedOn").isNull());
        assertEquals("", jdbc.queryForObject("select description from visit where id = ?", String.class, id));

        // A later edit does not bring it back.
        JsonNode after = v.putVisitOk(t, id, v.visitBody(HUT, "2021", at(60)));
        assertTrue(after.get("deleted").asBoolean());
        assertEquals(2, after.get("revision").asLong());
    }

    @Test
    void deletingAVisitTheServerNeverHadStoresNothing() throws Exception {
        String t = f.register(A);
        JsonNode got = v.untick(t, UUID.randomUUID(), HUT, at(0));
        assertTrue(got.get("deleted").asBoolean());
        assertEquals(0, jdbc.queryForObject("select count(*) from visit", Integer.class));
    }

    @Test
    void changesPageBySince() throws Exception {
        String t = f.register(A);
        UUID hut = v.tick(t, HUT, "FRIENDS", at(0));
        UUID peak = v.tick(t, PEAK, "PRIVATE", at(1));
        v.tick(f.register(B), HUT, "FRIENDS", at(0)); // someone else's never shows

        JsonNode all = v.feed(t, "");
        assertEquals(2, all.get("visits").size());
        assertEquals(2, all.get("next").asLong());
        assertFalse(all.get("hasMore").asBoolean());

        JsonNode first = v.feed(t, "?limit=1");
        assertEquals(hut.toString(), first.get("visits").get(0).get("id").asText());
        assertTrue(first.get("hasMore").asBoolean());
        JsonNode second = v.feed(t, "?limit=1&since=" + first.get("next").asLong());
        assertEquals(peak.toString(), second.get("visits").get(0).get("id").asText());
        assertEquals("PRIVATE", second.get("visits").get(0).get("visibility").asText());
        assertFalse(second.get("hasMore").asBoolean());

        assertEquals(0, v.feed(t, "?since=2").get("visits").size());
        mvc.perform(get("/api/v1/visits?since=-1").header("Authorization", "Bearer " + t))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/visits")).andExpect(status().isUnauthorized());
    }

    @Test
    void someoneElsesIdIs409() throws Exception {
        String a = f.register(A);
        String b = f.register(B);
        UUID id = v.tick(a, HUT, "PUBLIC", at(0));
        v.putVisit(b, id, v.visitBody(HUT, null, at(1)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("This visit id is already in use."));
        // Not even a delete touches it.
        ObjectNode del = v.visitBody(HUT, null, at(2));
        del.put("deleted", true);
        v.putVisit(b, id, del).andExpect(status().isConflict());
        assertTrue(jdbc.queryForObject("select deleted_at is null from visit where id = ?", Boolean.class, id));
    }

    @Test
    void landmarkCannotChange() throws Exception {
        String t = f.register(A);
        UUID id = v.tick(t, HUT, "FRIENDS", at(0));
        v.putVisit(t, id, v.visitBody(PEAK, null, at(1)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A visit stays with its place."));
    }

    @Test
    void descriptionOver500Is400() throws Exception {
        String t = f.register(A);
        ObjectNode b = v.visitBody(HUT, null, at(0));
        b.put("description", "x".repeat(501));
        v.putVisit(t, UUID.randomUUID(), b)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("A description can be at most 500 characters."));
        b.put("description", "x".repeat(500));
        v.putVisit(t, UUID.randomUUID(), b).andExpect(status().isOk());
    }

    @Test
    void aLiveWriteNeedsAVisibility() throws Exception {
        String t = f.register(A);
        ObjectNode b = v.visitBody(HUT, null, at(0));
        b.putNull("visibility");
        v.putVisit(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
        b.remove("landmarkId");
        b.put("visibility", "FRIENDS");
        v.putVisit(t, UUID.randomUUID(), b).andExpect(status().isBadRequest());
    }

    @Test
    void aMissingDescriptionIsEmpty() throws Exception {
        String t = f.register(A);
        ObjectNode b = v.visitBody(HUT, null, at(0));
        b.remove("description");
        assertEquals("", v.putVisitOk(t, UUID.randomUUID(), b).get("description").asText());
    }
}
