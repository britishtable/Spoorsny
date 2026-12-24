package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.hike.ShareFixtures.run;
import static za.kaapspoor.server.hike.ShareFixtures.wkt;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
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
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.photo.PhotoFixtures;

/** The list of friends' hikes: friends only, shared and finished only, newest first, a page at a time. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class FriendsHikesApiTest {

    static final String ME = "me@example.com";
    /** What next was before it stopped carrying the finish time, and one with a day Postgres cannot hold. */
    static final String OLD_NEXT = next("2026-12-20T09:14:03Z|7b1c0a52-6a0f-4b6e-9a53-0d8a8f0f2f11");
    static final String FAR_NEXT = next("+999999999-12-31|7b1c0a52-6a0f-4b6e-9a53-0d8a8f0f2f11");
    static final ZoneId SA = ZoneId.of("Africa/Johannesburg");

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    PhotoFixtures p;
    ShareFixtures f;
    String token;
    UUID me;
    UUID sam;
    UUID thandi;
    UUID stranger;
    Instant base;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        p = new PhotoFixtures(mvc, json, jdbc, store);
        f = new ShareFixtures(jdbc);
        token = p.register(ME);
        me = p.userId(ME);
        sam = f.user("Sam van Wyk");
        thandi = f.user("Thandi Nkosi");
        stranger = f.user("A Stranger");
        f.befriend(me, sam);
        f.befriend(thandi, me);
        // Ten in the morning in South Africa, long enough ago that every hike made here is in the past.
        base = LocalDate.now(SA).minusDays(200).atTime(10, 0).atZone(SA).toInstant();
    }

    @AfterEach
    void tidy() {
        wipe();
    }

    private void wipe() {
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    private static String next(String plain) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(plain.getBytes(StandardCharsets.UTF_8));
    }

    private ResultActions list(String query) throws Exception {
        return mvc.perform(get("/api/v1/friends/hikes" + query).header("Authorization", "Bearer " + token));
    }

    private JsonNode page(String query) throws Exception {
        return json.readTree(list(query).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private static List<String> ids(JsonNode page) {
        List<String> out = new ArrayList<>();
        page.get("hikes").forEach(h -> out.add(h.get("id").asText()));
        return out;
    }

    /** A finished hike, so many days after the base time. */
    private UUID hike(UUID owner, String visibility, long days) {
        return f.hike(owner, visibility, null, base.plus(days, ChronoUnit.DAYS));
    }

    /** Every page from the first, following next. */
    private List<JsonNode> allPages(int limit) throws Exception {
        List<JsonNode> pages = new ArrayList<>();
        String next = "";
        do {
            pages.add(page("?limit=" + limit + "&before=" + next));
            JsonNode n = pages.get(pages.size() - 1).get("next");
            next = n.isNull() ? null : n.asText();
        } while (next != null);
        return pages;
    }

    @Test
    void listsFriendsFinishedSharedHikesNewestFirst() throws Exception {
        UUID oldest = hike(sam, "FRIENDS", 1);
        UUID middle = hike(thandi, "PUBLIC", 2);
        UUID newest = f.hike(sam, "FRIENDS", f.track(sam, wkt(run(0, 0, 0, 2000, 50))), base.plus(3, ChronoUnit.DAYS));
        LocalDate day = base.atZone(SA).toLocalDate().plusDays(4);
        jdbc.update("update hike set hiked_on = ? where id = ?", day, newest);
        JsonNode page = page("");
        assertThat(ids(page)).containsExactly(newest.toString(), middle.toString(), oldest.toString());
        assertThat(page.get("next").isNull()).isTrue();
        JsonNode first = page.get("hikes").get(0);
        assertThat(first.get("person").get("id").asText()).isEqualTo(sam.toString());
        assertThat(first.get("person").get("displayName").asText()).isEqualTo("Sam van Wyk");
        assertThat(first.get("person").get("relation").asText()).isEqualTo("FRIEND");
        assertThat(first.get("title").asText()).isEqualTo("Tokai loop");
        assertThat(first.get("date").asText()).isEqualTo(day.toString());
        // The figures are for the part of the track a friend is shown, the same as when the hike is opened.
        JsonNode opened = json.readTree(mvc.perform(get("/api/v1/hikes/" + newest + "/shared")
                .header("Authorization", "Bearer " + token)).andReturn().getResponse().getContentAsString());
        assertThat(first.get("distanceM").asDouble()).isBetween(500.0, 7000.0);
        for (String figure : new String[] {"distanceM", "ascentM", "durationS"}) {
            assertThat(first.get(figure)).isEqualTo(opened.get(figure));
        }
        assertThat(first.get("photoCount").asInt()).isZero();
        assertThat(first.get("firstPhotos").size()).isZero();
        // No track: no distance or climb, and the time is start to finish.
        JsonNode last = page.get("hikes").get(2);
        assertThat(last.get("distanceM").isNull()).isTrue();
        assertThat(last.get("durationS").asInt()).isEqualTo(5 * 3600);
    }

    @Test
    void theListCarriesNoLineNotesSummaryOrClockTimes() throws Exception {
        UUID id = f.hike(sam, "FRIENDS", f.track(sam, wkt(run(0, 0, 0, 2000, 50))), base);
        jdbc.update("update hike set notes = 'SECRET-NOTE', description = 'A story',"
                + " summary = '{\"text\":\"SECRET-SUMMARY\"}'::jsonb where id = ?", id);
        f.photo(sam, id, ShareFixtures.at(0, 1000), 600);
        String body = list("").andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(body).contains(id.toString());
        assertThat(body).doesNotContain("SECRET").doesNotContain("\"notes\"").doesNotContain("\"summary\"")
                .doesNotContain("\"line\"").doesNotContain("\"bbox\"").doesNotContain("startedAt").doesNotContain("finishedAt");
        assertThat(body).doesNotContainPattern("\\d{4}-\\d{2}-\\d{2}T");
    }

    @Test
    void leavesOutJustMeAndUnfinishedAndDeleted() throws Exception {
        UUID shown = hike(sam, "FRIENDS", 1);
        hike(sam, "PRIVATE", 2);
        f.hike(sam, "FRIENDS", null, null);
        UUID deleted = hike(sam, "FRIENDS", 3);
        jdbc.update("update hike set deleted_at = now() where id = ?", deleted);
        assertThat(ids(page(""))).containsExactly(shown.toString());
    }

    @Test
    void aStrangersEveryoneHikeIsNotListed() throws Exception {
        hike(stranger, "PUBLIC", 1);
        assertThat(ids(page(""))).isEmpty();
    }

    @Test
    void ownHikesAreNotListed() throws Exception {
        hike(me, "FRIENDS", 1);
        hike(me, "PUBLIC", 2);
        assertThat(ids(page(""))).isEmpty();
    }

    @Test
    void aBlockedFriendshipIsGoneFromTheList() throws Exception {
        hike(sam, "PUBLIC", 1);
        UUID kept = hike(thandi, "FRIENDS", 2);
        // A block through the API also ends the friendship.
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/v1/blocks/" + sam)
                .header("Authorization", "Bearer " + token)).andExpect(status().is2xxSuccessful());
        assertThat(jdbc.queryForObject("select count(*) from friendship", Integer.class)).isEqualTo(1);
        assertThat(ids(page(""))).containsExactly(kept.toString());
    }

    @Test
    void aBlockEitherWayHidesAFriendsHikesEvenWhileTheFriendshipRowStands() throws Exception {
        hike(sam, "PUBLIC", 1);
        hike(thandi, "FRIENDS", 2);
        f.block(sam, me);
        f.block(me, thandi);
        assertThat(ids(page(""))).isEmpty();
    }

    @Test
    void endingAFriendshipTakesTheirHikesOutAtOnce() throws Exception {
        hike(sam, "FRIENDS", 1);
        hike(sam, "PUBLIC", 2);
        assertThat(ids(page(""))).hasSize(2);
        jdbc.update("delete from friendship where ? in (user_a, user_b)", sam);
        assertThat(ids(page(""))).isEmpty();
    }

    @Test
    void aHiddenHikeOrPersonIsLeftOut() throws Exception {
        UUID hidden = hike(sam, "FRIENDS", 1);
        jdbc.update("update hike set hidden_at = now() where id = ?", hidden);
        hike(thandi, "FRIENDS", 2);
        jdbc.update("update app_user set hidden_at = now() where id = ?", thandi);
        UUID shown = hike(sam, "FRIENDS", 3);
        assertThat(ids(page(""))).containsExactly(shown.toString());
    }

    @Test
    void aHikeIReportedIsLeftOut() throws Exception {
        UUID reported = hike(sam, "FRIENDS", 1);
        UUID shown = hike(sam, "FRIENDS", 2);
        jdbc.update("insert into content_report (id, reporter_id, target_type, target_id, target_user_id, reason, created_at)"
                + " values (?, ?, 'HIKE', ?, ?, 'SPAM', now())", UUID.randomUUID(), me, reported, sam);
        assertThat(ids(page(""))).containsExactly(shown.toString());
        // Someone else's report changes nothing for me.
        jdbc.update("insert into content_report (id, reporter_id, target_type, target_id, target_user_id, reason, created_at)"
                + " values (?, ?, 'HIKE', ?, ?, 'SPAM', now())", UUID.randomUUID(), thandi, shown, sam);
        assertThat(ids(page(""))).containsExactly(shown.toString());
    }

    @Test
    void pagesOfTwentyNeitherRepeatNorSkip() throws Exception {
        Set<String> made = new HashSet<>();
        for (int i = 0; i < 45; i++) {
            // Hikes 19, 20 and 21 (counting from the newest) are of the same day: they straddle the first page's end.
            long day = i >= 24 && i <= 26 ? 25 : i;
            made.add(hike(i % 2 == 0 ? sam : thandi, i % 3 == 0 ? "PUBLIC" : "FRIENDS", day).toString());
        }
        JsonNode first = page("");
        assertThat(first.get("hikes").size()).isEqualTo(20);
        assertThat(first.get("next").isNull()).isFalse();
        JsonNode second = page("?before=" + first.get("next").asText());
        assertThat(second.get("hikes").size()).isEqualTo(20);
        JsonNode third = page("?before=" + second.get("next").asText());
        assertThat(third.get("hikes").size()).isEqualTo(5);
        assertThat(third.get("next").isNull()).isTrue();
        List<String> all = new ArrayList<>(ids(first));
        all.addAll(ids(second));
        all.addAll(ids(third));
        assertThat(all).hasSize(45).doesNotHaveDuplicates();
        assertThat(new HashSet<>(all)).isEqualTo(made);
    }

    @Test
    void aHikeFinishedWhileIPageDoesNotShiftTheNextPage() throws Exception {
        for (int i = 0; i < 25; i++) {
            hike(sam, "FRIENDS", i);
        }
        JsonNode first = page("");
        UUID fresh = hike(thandi, "FRIENDS", 100);
        JsonNode second = page("?before=" + first.get("next").asText());
        assertThat(second.get("hikes").size()).isEqualTo(5);
        List<String> all = new ArrayList<>(ids(first));
        all.addAll(ids(second));
        assertThat(all).hasSize(25).doesNotHaveDuplicates().doesNotContain(fresh.toString());
        assertThat(ids(page("")).get(0)).isEqualTo(fresh.toString());
    }

    /**
     * Reads next as an attacker would: as it stands, and as base64. It may hold the day and the id of the
     * page's last hike, which the page already shows, and nothing else.
     */
    @Test
    void theNextPageLinkSaysNothingThePageDoesNot() throws Exception {
        for (int i = 0; i < 6; i++) {
            UUID id = f.hike(sam, "FRIENDS", null, base.plus(i, ChronoUnit.DAYS).plus(17, ChronoUnit.MINUTES).plusSeconds(43));
            if (i % 2 == 0) {
                // The day they give is not the day they finished, which nobody is told.
                jdbc.update("update hike set hiked_on = ? where id = ?", base.atZone(SA).toLocalDate().minusDays(30 + i), id);
            }
        }
        List<JsonNode> pages = allPages(1);
        assertThat(pages).hasSize(6);
        for (JsonNode page : pages.subList(0, 5)) {
            String next = page.get("next").asText();
            JsonNode last = page.get("hikes").get(0);
            String decoded = new String(Base64.getUrlDecoder().decode(next), StandardCharsets.UTF_8);
            assertThat(decoded).isEqualTo(last.get("date").asText() + "|" + last.get("id").asText());
        }
    }

    /**
     * Someone with a second account can put hikes of their own, finished whenever they like, in their own
     * list. If the list were in order of finishing, where a friend's hike fell among them would give its time.
     */
    @Test
    void theOrderWithinADaySaysNothingOfWhenAHikeFinished() throws Exception {
        List<UUID> made = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            made.add(f.hike(i % 2 == 0 ? sam : thandi, "FRIENDS", null, base.plus(i * 10, ChronoUnit.MINUTES)));
        }
        List<String> byId = made.stream().map(UUID::toString).sorted(Comparator.reverseOrder()).toList();
        assertThat(ids(page(""))).isEqualTo(byId);
        List<String> paged = new ArrayList<>();
        allPages(5).forEach(page -> paged.addAll(ids(page)));
        assertThat(paged).isEqualTo(byId);
    }

    @Test
    void theListIsInOrderOfTheDayShown() throws Exception {
        UUID backdated = hike(sam, "FRIENDS", 9);
        jdbc.update("update hike set hiked_on = ? where id = ?", base.atZone(SA).toLocalDate(), backdated);
        // Eleven at night in UTC is already the next day in South Africa.
        UUID late = f.hike(sam, "FRIENDS", null, base.truncatedTo(ChronoUnit.DAYS).plus(47, ChronoUnit.HOURS));
        UUID dayAfter = hike(thandi, "FRIENDS", 1);
        JsonNode page = page("");
        assertThat(ids(page)).containsExactly(late.toString(), dayAfter.toString(), backdated.toString());
        assertThat(page.get("hikes").get(0).get("date").asText())
                .isEqualTo(base.atZone(SA).toLocalDate().plusDays(2).toString());
    }

    @Test
    void theNextPageStillComesWhenItsLastHikeHasGone() throws Exception {
        for (int i = 0; i < 6; i++) {
            hike(sam, "FRIENDS", i);
        }
        List<String> whole = ids(page(""));
        JsonNode first = page("?limit=3");
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", UUID.fromString(whole.get(2)));
        assertThat(ids(page("?limit=3&before=" + first.get("next").asText()))).isEqualTo(whole.subList(3, 6));
    }

    @Test
    void limitIsCappedAtFifty() throws Exception {
        for (int i = 0; i < 55; i++) {
            hike(sam, "FRIENDS", i);
        }
        assertThat(page("?limit=500").get("hikes").size()).isEqualTo(50);
        assertThat(page("?limit=3").get("hikes").size()).isEqualTo(3);
        list("?limit=0").andExpect(status().isBadRequest());
    }

    @Test
    void aBadBeforeIs400() throws Exception {
        for (String bad : new String[] {"nonsense", "%21%21", "bm9uc2Vuc2U", OLD_NEXT, FAR_NEXT, ""}) {
            ResultActions r = list("?before=" + bad);
            if (bad.isEmpty()) {
                r.andExpect(status().isOk());
            } else {
                r.andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("That page link isn't valid."));
            }
        }
    }

    @Test
    void firstPhotosAreAtMostThreeAndUnpinned() throws Exception {
        UUID id = f.hike(sam, "FRIENDS", f.track(sam, wkt(run(0, 0, 0, 2000, 50))), base);
        List<String> made = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            made.add(f.photo(sam, id, ShareFixtures.at(0, 1000), 5000 - i * 100).toString());
        }
        UUID hidden = f.photo(sam, id, ShareFixtures.at(0, 1000), 9000);
        jdbc.update("update photo set hidden_at = now() where id = ?", hidden);
        UUID deleted = f.photo(sam, id, ShareFixtures.at(0, 1000), 9500);
        jdbc.update("update photo set deleted_at = now() where id = ?", deleted);
        JsonNode h = page("").get("hikes").get(0);
        assertThat(h.get("photoCount").asInt()).isEqualTo(5);
        assertThat(h.get("firstPhotos").size()).isEqualTo(3);
        for (int i = 0; i < 3; i++) {
            JsonNode ph = h.get("firstPhotos").get(i);
            assertThat(ph.get("id").asText()).isEqualTo(made.get(i));
            assertThat(ph.get("pin").isNull()).isTrue();
            assertThat(ph.get("takenAt").isNull()).isTrue();
            assertThat(ph.get("thumbUrl").asText()).startsWith("https://api.test/api/v1/photos/" + made.get(i) + "/shared/thumb?");
        }
    }

    private void reaction(UUID who, UUID hike, UUID owner) {
        jdbc.update("insert into reaction (id, user_id, target_type, target_id, target_user_id, created_at)"
                + " values (?, ?, 'HIKE', ?, ?, now())", UUID.randomUUID(), who, hike, owner);
    }

    private UUID comment(UUID who, UUID hike, UUID owner) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into comment (id, user_id, target_type, target_id, target_user_id, body, created_at)"
                + " values (?, ?, 'HIKE', ?, ?, 'Hello', now())", id, who, hike, owner);
        return id;
    }

    @Test
    void theListCarriesCountsAndWhetherIReacted() throws Exception {
        UUID talked = hike(sam, "FRIENDS", 2);
        hike(sam, "FRIENDS", 1);
        reaction(me, talked, sam);
        reaction(thandi, talked, sam);
        comment(thandi, talked, sam);
        comment(sam, talked, sam);
        comment(me, talked, sam);
        JsonNode first = page("").get("hikes").get(0);
        assertThat(first.get("reactionCount").asInt()).isEqualTo(2);
        assertThat(first.get("commentCount").asInt()).isEqualTo(3);
        assertThat(first.get("reacted").asBoolean()).isTrue();
        JsonNode second = page("").get("hikes").get(1);
        assertThat(second.get("reactionCount").asInt()).isZero();
        assertThat(second.get("commentCount").asInt()).isZero();
        assertThat(second.get("reacted").asBoolean()).isFalse();
    }

    @Test
    void countsLeaveOutPeopleBlockedWithMeAndWhatIsHiddenOrIReported() throws Exception {
        UUID id = hike(sam, "FRIENDS", 1);
        reaction(stranger, id, sam);
        comment(stranger, id, sam);
        jdbc.update("update comment set hidden_at = now() where id = ?", comment(sam, id, sam));
        jdbc.update("insert into content_report (id, reporter_id, target_type, target_id, target_user_id, reason, created_at)"
                + " values (?, ?, 'COMMENT', ?, ?, 'SPAM', now())", UUID.randomUUID(), me, comment(sam, id, sam), sam);
        assertThat(page("").get("hikes").get(0).get("commentCount").asInt()).isEqualTo(1);
        f.block(stranger, me);
        JsonNode h = page("").get("hikes").get(0);
        assertThat(h.get("reactionCount").asInt()).isZero();
        assertThat(h.get("commentCount").asInt()).isZero();
    }

    @Test
    void anUnverifiedAccountGetsNoList() throws Exception {
        String unverified = p.registerUnverified("new@example.com");
        mvc.perform(get("/api/v1/friends/hikes").header("Authorization", "Bearer " + unverified))
                .andExpect(status().isForbidden());
    }

    @Test
    void signedOutIs401() throws Exception {
        mvc.perform(get("/api/v1/friends/hikes")).andExpect(status().isUnauthorized());
    }

    @Test
    void thirtyFriendsWithFiftyHikesEachAnswersInOneSecond() throws Exception {
        List<Object[]> users = new ArrayList<>();
        List<Object[]> friendships = new ArrayList<>();
        List<Object[]> hikes = new ArrayList<>();
        for (int u = 0; u < 30; u++) {
            UUID id = UUID.randomUUID();
            users.add(new Object[] {id, "friend" + u + "-" + id + "@example.com", "Friend " + u});
            friendships.add(new Object[] {me, id, me, id});
            for (int i = 0; i < 50; i++) {
                hikes.add(new Object[] {UUID.randomUUID(), id, java.sql.Timestamp.from(base.minus(u * 50L + i, ChronoUnit.MINUTES))});
            }
        }
        jdbc.batchUpdate("insert into app_user (id, email, email_verified, display_name, created_at) values (?, ?, true, ?, now())", users);
        jdbc.batchUpdate("insert into friendship (user_a, user_b, created_at)"
                + " values (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now())", friendships);
        jdbc.batchUpdate("insert into hike (id, user_id, visibility, notes_visibility, title, hide_ends, finished_at,"
                + " client_updated_at, revision, received_at) values (?, ?, 'FRIENDS', 'PRIVATE', 'A hike', true, ?, now(), 1, now())", hikes);
        jdbc.execute("analyze hike");
        page("");
        long started = System.nanoTime();
        JsonNode first = page("");
        JsonNode second = page("?before=" + first.get("next").asText());
        long tookMs = (System.nanoTime() - started) / 1_000_000;
        assertThat(first.get("hikes").size()).isEqualTo(20);
        assertThat(second.get("hikes").size()).isEqualTo(20);
        assertThat(tookMs).as("two pages took %d ms", tookMs).isLessThan(1000);
    }
}
