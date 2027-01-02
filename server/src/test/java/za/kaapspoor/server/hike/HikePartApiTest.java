package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.hike.ShareFixtures.at;
import static za.kaapspoor.server.hike.ShareFixtures.run;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.mock.web.MockPart;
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
import za.kaapspoor.server.visit.VisitFixtures;

/**
 * The part of its recording that is the hike. The walk is 3 km due east from 06:00Z to 09:00Z; its part is the first
 * 2 km, to 08:00Z. What lies east of that is the way home, which nobody but the owner may be sent.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class HikePartApiTest {

    static final String A = "a@example.com";
    static final String B = "b@example.com";
    static final String SIX = "2026-12-01T06:00:00Z";
    static final String EIGHT = "2026-12-01T08:00:00Z";
    static final String NINE = "2026-12-01T09:00:00Z";
    static final String MOVED = "2026-12-01T10:00:00Z";
    static final String OUTSIDE = "A hike's line must be inside the part of its recording that is the hike.";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    PhotoFixtures p;
    ShareFixtures f;
    VisitFixtures v;
    String a;
    String b;
    UUID owner;
    UUID file;
    UUID hike;
    boolean hideEnds;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        wipe();
        p = new PhotoFixtures(mvc, json, jdbc, store);
        f = new ShareFixtures(jdbc);
        v = new VisitFixtures(mvc, json, jdbc, store);
        a = p.register(A);
        b = p.register(B);
        owner = p.userId(A);
        f.befriend(owner, p.userId(B));
        file = upload();
        hike = UUID.randomUUID();
        hideEnds = false;
    }

    @AfterEach
    void wipe() {
        TestData.wipe(jdbc);
        jdbc.update("delete from route where id = 'r-part'");
        store.keys().forEach(store::delete);
    }

    private UUID upload() {
        UUID id = UUID.randomUUID();
        store.put("tracks/" + owner + "/" + id + ".json.gz", 1234, clock.instant());
        return id;
    }

    /** What every write here says of the hike, and nothing of its line or figures. */
    private ObjectNode body(String title, long second, String finishedAt) {
        ObjectNode n = p.hikeBody("FRIENDS", clock.instant().plusSeconds(second), true);
        n.put("title", title).put("hideEnds", hideEnds).put("startedAt", SIX).put("finishedAt", finishedAt);
        n.putObject("summary").put("version", 1).putObject("actual").put("elapsedS", 10800);
        return n;
    }

    private static ObjectNode figures(ObjectNode body, double distanceM, int ascentM, int movingS, int mark) {
        return body.put("distanceM", distanceM).put("ascentM", ascentM).put("movingS", movingS).put("figuresMark", mark);
    }

    private static ObjectNode line(ObjectNode body, UUID file, double toM, String endedAt) {
        ObjectNode line = body.putObject("line").put("fileId", file.toString()).put("source", "RECORDED");
        line.put("startedAt", SIX).put("endedAt", endedAt);
        line.putArray("bbox").add(at(0, 0)[0]).add(at(0, 0)[1]).add(at(toM, 0)[0]).add(at(toM, 0)[1]);
        ArrayNode segment = line.putArray("line").addArray();
        run(0, 0, toM, 0, 50).forEach(at -> segment.addArray().add(at[0]).add(at[1]));
        return body;
    }

    /** The whole walk, as an app that knows nothing of parts sends it. */
    private ObjectNode whole(String title, long second) {
        return line(figures(body(title, second, NINE), 3000, 200, 9000, 103), file, 3000, NINE);
    }

    private ObjectNode part(String title, long second, String movedAt) {
        ObjectNode n = line(figures(body(title, second, EIGHT), 2000, 150, 6000, 3), file, 2000, EIGHT);
        ((ObjectNode) n.get("line")).putObject("part").putNull("from").put("to", EIGHT).put("movedAt", movedAt);
        return n;
    }

    private ObjectNode wholeAgain(String title, long second, String movedAt) {
        ObjectNode n = whole(title, second);
        ((ObjectNode) n.get("line")).putObject("part").putNull("from").putNull("to").put("movedAt", movedAt);
        return n;
    }

    private JsonNode read(ResultActions r) throws Exception {
        return json.readTree(r.andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private JsonNode put(ObjectNode body) throws Exception {
        return read(p.putHike(a, hike, body));
    }

    private ResultActions ask(String token, String path) throws Exception {
        return mvc.perform(get(path).header("Authorization", "Bearer " + token));
    }

    private static void isThePart(JsonNode h) {
        JsonNode line = h.get("line");
        assertThat(line.get("part").get("to").asText()).isEqualTo(EIGHT);
        assertThat(line.get("part").get("from").isNull()).isTrue();
        assertThat(line.get("startedAt").asText()).isEqualTo(SIX);
        assertThat(line.get("endedAt").asText()).isEqualTo(EIGHT);
        assertThat(line.get("line").get(0)).hasSize(41);
        assertThat(line.get("bbox").get(2).asDouble()).isCloseTo(at(2000, 0)[0], within(1e-6));
        assertThat(h.get("distanceM").asDouble()).isEqualTo(2000);
        assertThat(h.get("ascentM").asInt()).isEqualTo(150);
        assertThat(h.get("movingS").asInt()).isEqualTo(6000);
        assertThat(h.get("figuresMark").asInt()).isEqualTo(3);
        assertThat(h.get("startedAt").asText()).isEqualTo(SIX);
        assertThat(h.get("finishedAt").asText()).isEqualTo(EIGHT);
    }

    private static void isTheWhole(JsonNode h) {
        assertThat(h.get("line").get("endedAt").asText()).isEqualTo(NINE);
        assertThat(h.get("line").get("line").get(0)).hasSize(61);
        assertThat(h.get("distanceM").asDouble()).isEqualTo(3000);
        assertThat(h.get("figuresMark").asInt()).isEqualTo(103);
        assertThat(h.get("finishedAt").asText()).isEqualTo(NINE);
    }

    private void hasNoPart() {
        assertThat(jdbc.queryForObject("select num_nonnulls(part_from, part_to, part_moved_at) from hike where id = ?", Integer.class, hike)).isZero();
    }

    @Test
    void aPartIsKeptWithItsLineAndFiguresWhateverTheirMark() throws Exception {
        JsonNode first = put(whole("Walk", 0));
        isTheWhole(first);
        assertThat(first.has("part")).isTrue();
        assertThat(first.get("part").isNull()).isTrue();
        assertThat(first.get("line").has("part")).isTrue();
        assertThat(first.get("line").get("part").isNull()).isTrue();

        isThePart(put(part("Walk", 1, MOVED)));

        JsonNode sent = read(ask(a, "/api/v2/hikes")).get("hikes").get(0);
        isThePart(sent);
        assertThat(sent.get("line").get("part").get("movedAt").asText()).isEqualTo(MOVED);
        assertThat(sent.get("part")).isEqualTo(sent.get("line").get("part"));
    }

    @Test
    void anAppThatKnowsNothingOfPartsCannotBringTheWholeLineBack() throws Exception {
        put(whole("Walk", 0));
        put(part("Walk", 1, MOVED));
        clock.advance(60);

        JsonNode changed = put(whole("Changed", 0));
        assertThat(changed.get("title").asText()).isEqualTo("Changed");
        isThePart(changed);

        clock.advance(60);
        JsonNode again = put(figures(body("Again", 0, NINE), 3000, 200, 9000, 103));
        assertThat(again.get("title").asText()).isEqualTo("Again");
        isThePart(again);

        // Nor from a write older than what is stored, whatever its figures were measured on.
        isThePart(put(whole("Old", -30)));
        isThePart(put(figures(body("Old", -30, NINE), 3000, 200, 9000, 203)));
        assertThat(f.metresFrom(shared(b), at(3000, 0))).isGreaterThan(990);
    }

    @Test
    void figuresOfTheSamePartAreTakenByTheirMark() throws Exception {
        put(part("Walk", 0, MOVED));

        ObjectNode better = part("Older", -30, MOVED).put("distanceM", 2010).put("figuresMark", 103);
        JsonNode h = put(better);
        assertThat(h.get("title").asText()).isEqualTo("Walk");
        assertThat(h.get("distanceM").asDouble()).isEqualTo(2010);

        h = put(part("Newer", 0, MOVED));
        assertThat(h.get("title").asText()).isEqualTo("Newer");
        assertThat(h.get("distanceM").asDouble()).isEqualTo(2010);
        assertThat(h.get("figuresMark").asInt()).isEqualTo(103);
    }

    @Test
    void aLaterMoveIsTakenFromAnOlderWrite() throws Exception {
        put(whole("Walk", 0));
        clock.advance(60);
        // The first move, and then a later one, each from a phone that had not heard of the newer title.
        long revision = put(whole("Newer", 0)).get("revision").asLong();
        JsonNode moved = put(part("Older", -30, MOVED).put("hideEnds", true));
        isThePart(moved);
        assertThat(moved.get("title").asText()).isEqualTo("Newer");
        assertThat(moved.get("hideEnds").asBoolean()).isFalse();
        assertThat(moved.get("revision").asLong()).isGreaterThan(revision);

        JsonNode later = put(wholeAgain("Older", -30, "2026-12-01T10:00:01Z"));
        isTheWhole(later);
        assertThat(later.get("title").asText()).isEqualTo("Newer");
        assertThat(later.get("revision").asLong()).isGreaterThan(moved.get("revision").asLong());
        // Sent again, it changes nothing.
        assertThat(put(wholeAgain("Older", -30, "2026-12-01T10:00:01Z")).get("revision")).isEqualTo(later.get("revision"));
    }

    @Test
    void anEarlierMoveDoesNotUndoALaterOne() throws Exception {
        JsonNode moved = put(part("Walk", 0, MOVED));
        clock.advance(60);
        JsonNode newer = put(wholeAgain("Newer", 0, "2026-12-01T09:59:59Z"));
        isThePart(newer);
        assertThat(newer.get("line").get("part").get("movedAt").asText()).isEqualTo(MOVED);
        assertThat(newer.get("title").asText()).isEqualTo("Newer");
        assertThat(newer.get("revision").asLong()).isGreaterThan(moved.get("revision").asLong());
    }

    @Test
    void theWholeComesBackWhenBothMarksAreTakenOff() throws Exception {
        put(part("Walk", 0, MOVED));
        JsonNode h = put(wholeAgain("Walk", 1, "2026-12-01T10:05:00Z"));
        isTheWhole(h);
        assertThat(h.get("line").get("part").toString())
                .isEqualTo("{\"from\":null,\"to\":null,\"movedAt\":\"2026-12-01T10:05:00Z\"}");
        // The whole again is a choice too: an earlier trim does not undo it.
        isTheWhole(put(part("Walk", 2, MOVED)));
    }

    @Test
    void aMoveFromAClockThatIsFastIsTakenAsNow() throws Exception {
        put(whole("Walk", 0));
        JsonNode h = put(part("Walk", 1, clock.instant().plusSeconds(86_400).toString()));
        assertThat(Instant.parse(h.get("line").get("part").get("movedAt").asText())).isEqualTo(clock.instant());
        isThePart(h);
        clock.advance(60);
        isTheWhole(put(wholeAgain("Walk", 0, clock.instant().toString())));
    }

    @Test
    void aLineOrFinishOutsideItsPartIs400() throws Exception {
        put(whole("Walk", 0));
        List<Consumer<ObjectNode>> wrong = List.of(
                n -> partOf(n).remove("movedAt"),
                n -> partOf(n).put("from", EIGHT),
                n -> partOf(n).put("from", NINE),
                n -> {
                    partOf(n).put("from", "2026-12-01T06:00:00.001Z");
                    n.put("startedAt", "2026-12-01T06:00:01Z");
                },
                n -> {
                    partOf(n).put("from", "2026-12-01T06:00:00.001Z");
                    ((ObjectNode) n.get("line")).put("startedAt", "2026-12-01T06:00:01Z");
                },
                n -> ((ObjectNode) n.get("line")).put("endedAt", "2026-12-01T08:00:00.001Z"),
                n -> n.put("finishedAt", "2026-12-01T08:00:00.001Z"));
        for (Consumer<ObjectNode> how : wrong) {
            ObjectNode n = part("Walk", 1, MOVED);
            how.accept(n);
            p.putHike(a, hike, n).andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value(OUTSIDE));
        }
        hasNoPart();

        ObjectNode exact = part("Walk", 1, MOVED);
        partOf(exact).put("from", SIX);
        assertThat(put(exact).get("line").get("part").get("from").asText()).isEqualTo(SIX);
    }

    private static ObjectNode partOf(ObjectNode body) {
        return (ObjectNode) body.get("line").get("part");
    }

    @Test
    void anotherFileBringsItsOwnPartOrNone() throws Exception {
        put(part("Walk", 0, MOVED));
        UUID first = file;
        file = upload();
        isTheWhole(put(whole("Walk", 1)));
        hasNoPart();

        // Its own part, though that was moved before the first file's was.
        file = upload();
        isThePart(put(part("Walk", 2, "2026-12-01T09:30:00Z")));
        assertThat(store.keys()).doesNotContain("tracks/" + owner + "/" + first + ".json.gz");
    }

    @Test
    void anotherFileThatIsNotThereYetLeavesThePart() throws Exception {
        put(part("Walk", 0, MOVED));
        file = UUID.randomUUID();
        JsonNode h = put(whole("Changed", 1));
        assertThat(h.get("title").asText()).isEqualTo("Changed");
        isThePart(h);
    }

    @Test
    void anOlderWriteGivesItsPartToAHikeThatHasNoLine() throws Exception {
        put(body("Newer", 0, NINE));
        JsonNode h = put(part("Older", -30, MOVED));
        assertThat(h.get("title").asText()).isEqualTo("Newer");
        isThePart(h);
    }

    @Test
    void aHikeDeletedHasNoPart() throws Exception {
        put(part("Walk", 0, MOVED));
        assertThat(put(body("Walk", 3, NINE).put("deleted", true)).get("part").isNull()).isTrue();
        hasNoPart();
        assertThat(jdbc.queryForObject("select finished_at is null from hike where id = ?", Boolean.class, hike)).isTrue();
    }

    /** A deletion's line is not looked at, so nothing that is wrong with it may stand in the way. */
    @Test
    void aDeletionIsTakenWhateverItSaysOfThePart() throws Exception {
        put(part("Walk", 0, MOVED));
        ObjectNode gone = part("Walk", 1, MOVED).put("deleted", true);
        partOf(gone).remove("movedAt");
        assertThat(put(gone).get("deleted").asBoolean()).isTrue();
        hasNoPart();
    }

    @Test
    void lineRemovedTakesOnlyTheFileItNames() throws Exception {
        put(part("Walk", 0, MOVED));
        clock.advance(60);
        for (long second : new long[] {0, -30}) {
            ObjectNode other = figures(body("Walk", second, NINE), 3000, 200, 9000, 203);
            isThePart(put(other.put("lineRemoved", true).put("removedFileId", UUID.randomUUID().toString())));
        }
        assertThat(put(body("Walk", -30, NINE).put("lineRemoved", true).put("removedFileId", file.toString())).get("line").isNull()).isTrue();

        file = upload();
        isTheWhole(put(wholeAgain("Walk", 1, "2026-12-01T10:05:00Z")));
        // Figures sent with the removal of another line are not of this one, however well measured.
        ObjectNode other = figures(body("Walk", 2, NINE), 2500, 200, 9000, 203);
        isTheWhole(put(other.put("lineRemoved", true).put("removedFileId", UUID.randomUUID().toString())));
        assertThat(put(body("Walk", 3, NINE).put("lineRemoved", true)).get("line").isNull()).isTrue();
    }

    /** The made hike, trimmed, and then the hiker's own hike, which has no line yet and which friends see. */
    private UUID ownBesideATrimmedOne(long second) throws Exception {
        hike = file;
        put(part("Hike 1 Dec 2026", -120, MOVED));
        UUID own = UUID.randomUUID();
        read(p.putHike(a, own, body("My walk", second, NINE)));
        return own;
    }

    private void friendsGetThePart(UUID id) throws Exception {
        JsonNode h = read(ask(b, "/api/v1/hikes/" + id + "/shared"));
        nothingOutside(h.get("line"));
        figuresOfThePart(h);
    }

    private int durationForFriends(UUID id) throws Exception {
        for (JsonNode h : read(ask(b, "/api/v1/friends/hikes")).get("hikes")) {
            if (h.get("id").asText().equals(id.toString())) {
                assertThat(read(ask(b, "/api/v1/hikes/" + id + "/shared")).get("durationS")).isEqualTo(h.get("durationS"));
                return h.get("durationS").asInt();
            }
        }
        throw new AssertionError("Not in the list");
    }

    private static void keepsItsMarks(JsonNode h) {
        assertThat(h.get("line").isNull()).isTrue();
        assertThat(h.get("part").toString()).isEqualTo("{\"from\":null,\"to\":\"" + EIGHT + "\",\"movedAt\":\"" + MOVED + "\"}");
        assertThat(h.get("startedAt").asText()).isEqualTo(SIX);
        assertThat(h.get("finishedAt").asText()).isEqualTo(EIGHT);
        assertThat(h.get("distanceM").asDouble()).isEqualTo(2000);
    }

    /** True: the write is newer than the hike that takes the file; false: older, and that hike has no line. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aHikeThatTakesATrimmedFileTakesItsPart(boolean newer) throws Exception {
        UUID own = ownBesideATrimmedOne(0);
        long second = newer ? 1 : -30;
        ObjectNode earlier = wholeAgain("With it", second, "2026-12-01T09:59:59Z");
        for (ObjectNode write : List.of(whole("With it", second), earlier)) {
            JsonNode h = read(p.putHike(a, own, write));
            assertThat(h.get("title").asText()).isEqualTo(newer ? "With it" : "My walk");
            isThePart(h);
            assertThat(h.get("line").get("part").get("movedAt").asText()).isEqualTo(MOVED);
            friendsGetThePart(own);
            // Another that takes it from the made hike again, which has it back once this one is gone.
            read(p.putHike(a, own, body("", 2, NINE).put("deleted", true)));
            file = upload(file);
            put(part("Hike 1 Dec 2026", 2, MOVED));
            own = UUID.randomUUID();
            read(p.putHike(a, own, body("My walk", 0, NINE)));
        }
    }

    private UUID upload(UUID id) {
        store.put("tracks/" + owner + "/" + id + ".json.gz", 1234, clock.instant());
        return id;
    }

    /** The walk between two of its times, at 1 km an hour from 06:00Z; either mark may be null. */
    private ObjectNode between(String title, long second, String from, String to, String movedAt) {
        double fromM = from == null ? 0 : metresAt(from);
        double toM = to == null ? 3000 : metresAt(to);
        ObjectNode n = figures(body(title, second, to == null ? NINE : to), toM - fromM, 70, 2400, 3).put("startedAt", from == null ? SIX : from);
        ObjectNode line = (ObjectNode) line(n, file, toM, to == null ? NINE : to).get("line");
        line.put("startedAt", from == null ? SIX : from);
        ArrayNode segment = line.putArray("line").addArray();
        run(fromM, 0, toM, 0, 50).forEach(at -> segment.addArray().add(at[0]).add(at[1]));
        line.putObject("part").put("from", from).put("to", to).put("movedAt", movedAt);
        return n;
    }

    private static double metresAt(String time) {
        return Duration.between(Instant.parse(SIX), Instant.parse(time)).toMinutes() * 1000 / 60.0;
    }

    private static void isBetween(JsonNode h, String from, String to, String movedAt) {
        JsonNode part = h.get("line").get("part");
        assertThat(part.get("from").asText(null)).isEqualTo(from);
        assertThat(part.get("to").asText(null)).isEqualTo(to);
        assertThat(part.get("movedAt").asText()).isEqualTo(movedAt);
        String start = from == null ? SIX : from;
        String finish = to == null ? NINE : to;
        assertThat(h.get("startedAt").asText()).isEqualTo(start);
        assertThat(h.get("finishedAt").asText()).isEqualTo(finish);
        assertThat(h.get("line").get("startedAt").asText()).isEqualTo(start);
        assertThat(h.get("line").get("endedAt").asText()).isEqualTo(finish);
        double metres = metresAt(finish) - metresAt(start);
        assertThat(h.get("distanceM").asDouble()).isEqualTo(metres);
        assertThat(h.get("line").get("line").get(0)).hasSize((int) Math.round(metres / 50) + 1);
    }

    /** The hiker ended their own hike sooner than the made one, and said so before the made one was last moved. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aNarrowerPartOnTheTakingWriteIsTakenThoughItWasMovedEarlier(boolean newer) throws Exception {
        UUID own = ownBesideATrimmedOne(0);
        JsonNode h = read(p.putHike(a, own, between("With it", newer ? 1 : -30, null, "2026-12-01T07:00:00Z", "2026-12-01T09:30:00Z")));
        isBetween(h, null, "2026-12-01T07:00:00Z", "2026-12-01T10:00:00.001Z");
        assertThat(h.get("title").asText()).isEqualTo(newer ? "With it" : "My walk");
        assertThat(h.get("figuresMark").asInt()).isEqualTo(3);
        assertThat(durationForFriends(own)).isEqualTo(3600);
        keepsItsMarks(listed(hike, 0));
        // The made hike's own marks, sent again, do not reach it.
        put(part("Made", 2, MOVED));
        assertThat(listed(own, 0)).isEqualTo(h);
    }

    @Test
    void aNarrowerPartMovedLaterKeepsItsOwnMoment() throws Exception {
        UUID own = ownBesideATrimmedOne(0);
        // The same finish is inside, and so is a start where the made hike never moved it.
        isBetween(read(p.putHike(a, own, between("With it", 1, "2026-12-01T06:30:00Z", EIGHT, "2026-12-01T10:20:00Z"))),
                "2026-12-01T06:30:00Z", EIGHT, "2026-12-01T10:20:00Z");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aWiderPartOnTheTakingWriteWidensNothingThoughItWasMovedLater(boolean newer) throws Exception {
        UUID own = ownBesideATrimmedOne(0);
        ObjectNode wider = wholeAgain("With it", newer ? 1 : -30, "2026-12-01T10:05:00Z");
        isThePart(read(p.putHike(a, own, wider)));
        // Sent again, its answer lost, it is not a later move: the hiker has not seen the narrower one yet.
        JsonNode again = read(p.putHike(a, own, wider));
        isThePart(again);
        assertThat(again.get("line").get("part").get("movedAt").asText()).isEqualTo("2026-12-01T10:05:00.001Z");
        friendsGetThePart(own);
        keepsItsMarks(listed(hike, 0));

        // Once it has the line, a later move of its own is the hiker's word on it, as on any hike.
        isTheWhole(read(p.putHike(a, own, wholeAgain("With it", 2, "2026-12-01T10:05:00.002Z"))));
        assertThat(durationForFriends(own)).isEqualTo(10800);
    }

    /** Taken as now each time, the same write would be later than what it was answered with. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aWiderPartFromAClockThatIsFastWaitsForItsMoment(boolean newer) throws Exception {
        UUID own = ownBesideATrimmedOne(0);
        JsonNode made = listed(hike, 0);
        Instant ahead = clock.instant().plusSeconds(120);
        ObjectNode write = wholeAgain("With it", newer ? 1 : -30, ahead.toString());
        for (long second : new long[] {0, 60, 60}) {
            clock.advance(second);
            JsonNode h = read(p.putHike(a, own, write));
            assertThat(h.get("line").isNull()).isTrue();
            assertThat(h.get("part").isNull()).isTrue();
            assertThat(h.get("title").asText()).isEqualTo(newer ? "With it" : "My walk");
            assertThat(listed(hike, 0)).isEqualTo(made);
        }
        clock.advance(1);
        for (int i = 0; i < 2; i++) {
            JsonNode h = read(p.putHike(a, own, write));
            isThePart(h);
            assertThat(Instant.parse(h.get("line").get("part").get("movedAt").asText())).isEqualTo(ahead.plusMillis(1));
            clock.advance(60);
        }
        friendsGetThePart(own);
    }

    /** Only a part that is wider than the made hike's waits: a narrower one from a clock that is fast is taken at once, or no such phone could ever join. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aNarrowerPartFromAClockThatIsFastIsTakenAtOnce(boolean newer) throws Exception {
        UUID own = ownBesideATrimmedOne(0);
        Instant ahead = clock.instant().plusSeconds(120);
        JsonNode h = read(p.putHike(a, own, between("With it", newer ? 1 : -30, null, "2026-12-01T07:00:00Z", ahead.toString())));
        isBetween(h, null, "2026-12-01T07:00:00Z", clock.instant().toString());
        keepsItsMarks(listed(hike, 0));
        assertThat(durationForFriends(own)).isEqualTo(3600);
    }

    /** Nor does a made hike that was never trimmed make any part wait, however wide, whatever the phone's clock says. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aPartFromAClockThatIsFastIsTakenAtOnceFromAMadeHikeWithNoPart(boolean newer) throws Exception {
        hike = file;
        put(whole("Made", -120));
        UUID own = UUID.randomUUID();
        read(p.putHike(a, own, body("My walk", 0, NINE)));
        Instant ahead = clock.instant().plusSeconds(120);
        JsonNode h = read(p.putHike(a, own, wholeAgain("With it", newer ? 1 : -30, ahead.toString())));
        isTheWhole(h);
        assertThat(Instant.parse(h.get("line").get("part").get("movedAt").asText())).isEqualTo(clock.instant());
        assertThat(listed(hike, 0).get("line").isNull()).isTrue();
    }

    /** The hiker's own hike lost its line and kept its marks: a write they refuse brings no line of another hike's either. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void theMarksOfTheTakingHikeAreNotUndoneByAnEarlierMove(boolean newer) throws Exception {
        UUID made = file;
        read(p.putHike(a, made, part("Made", -120, MOVED)));
        file = upload();
        put(between("My walk", -110, null, "2026-12-01T07:00:00Z", "2026-12-01T09:45:00Z"));
        JsonNode before = put(body("My walk", 0, NINE).put("lineRemoved", true));
        file = made;
        long second = newer ? 1 : -30;
        for (ObjectNode write : List.of(between("With it", second, null, "2026-12-01T07:30:00Z", "2026-12-01T09:30:00Z"), whole("With it", second))) {
            JsonNode h = put(write);
            assertThat(h.get("line").isNull()).isTrue();
            for (String field : new String[] {"part", "startedAt", "finishedAt", "distanceM"}) {
                assertThat(h.get(field)).as(field).isEqualTo(before.get(field));
            }
            isThePart(listed(made, 0));
        }
        isBetween(put(between("With it", second, null, "2026-12-01T07:30:00Z", "2026-12-01T09:50:00Z")), null, "2026-12-01T07:30:00Z", "2026-12-01T10:00:00.001Z");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void noLineIsTakenWhenEachPartIsWiderOnOneSide(boolean newer) throws Exception {
        UUID own = ownBesideATrimmedOne(0);
        JsonNode made = listed(hike, 0);
        JsonNode before = listed(own, 0);
        String half = "2026-12-01T06:30:00Z";
        for (String movedAt : new String[] {"2026-12-01T09:30:00Z", "2026-12-01T10:30:00Z"}) {
            JsonNode h = read(p.putHike(a, own, between("With it", newer ? 1 : -30, half, NINE, movedAt)));
            assertThat(h.get("line").isNull()).isTrue();
            assertThat(h.get("part").isNull()).isTrue();
            assertThat(h.get("title").asText()).isEqualTo(newer ? "With it" : "My walk");
            for (String field : new String[] {"startedAt", "finishedAt", "distanceM", "ascentM", "movingS", "figuresMark"}) {
                assertThat(h.get(field)).as(field).isEqualTo(before.get(field));
            }
            if (!newer) {
                assertThat(h).isEqualTo(before);
            }
            assertThat(listed(hike, 0)).isEqualTo(made);
        }
        // With the narrower of the two on each side.
        isBetween(read(p.putHike(a, own, between("With it", newer ? 2 : -30, half, EIGHT, "2026-12-01T10:40:00Z"))), half, EIGHT, "2026-12-01T10:40:00Z");
        keepsItsMarks(listed(hike, 0));
    }

    @Test
    void aNewHikeWhoseLineIsNotTakenHasNoTimesOfItYet() throws Exception {
        hike = file;
        put(part("Made", -120, MOVED));
        UUID own = UUID.randomUUID();
        JsonNode h = read(p.putHike(a, own, between("New", 0, "2026-12-01T06:30:00Z", NINE, "2026-12-01T10:30:00Z")));
        assertThat(h.get("title").asText()).isEqualTo("New");
        for (String field : new String[] {"line", "part", "startedAt", "finishedAt", "distanceM"}) {
            assertThat(h.get(field).isNull()).as(field).isTrue();
        }
    }

    @Test
    void aHikeWhoseTrimmedFileIsTakenKeepsItsTimes() throws Exception {
        UUID own = ownBesideATrimmedOne(0);
        read(p.putHike(a, own, whole("With it", 1)));
        keepsItsMarks(read(ask(a, "/api/v2/hikes")).get("hikes").valueStream()
                .filter(h -> h.get("id").asText().equals(hike.toString())).findFirst().orElseThrow());
        assertThat(durationForFriends(hike)).isEqualTo(7200);
        // Its phone, with an app from before, sends the whole again.
        keepsItsMarks(put(whole("Hike 1 Dec 2026", 2)));
        assertThat(durationForFriends(hike)).isEqualTo(7200);
    }

    @ParameterizedTest
    @CsvSource({"true,true", "true,false", "false,true", "false,false"})
    void aHikeThatLosesItsLineKeepsItsTimes(boolean newer, boolean named) throws Exception {
        put(part("Walk", 0, MOVED));
        ObjectNode removal = body("Walk", newer ? 1 : -30, NINE).put("lineRemoved", true);
        keepsItsMarks(put(named ? removal.put("removedFileId", file.toString()) : removal));
        assertThat(durationForFriends(hike)).isEqualTo(7200);

        upload(file);
        for (ObjectNode old : List.of(whole("Old", -30), body("Changed", 2, NINE), whole("Changed", 3))) {
            keepsItsMarks(put(old));
            assertThat(durationForFriends(hike)).isEqualTo(7200);
        }
        // The same part's line can come back, and a later move is taken.
        isThePart(put(part("Walk", 4, MOVED)));
        put(body("Walk", 5, NINE).put("lineRemoved", true));
        upload(file);
        isTheWhole(put(wholeAgain("Walk", 6, "2026-12-01T10:05:00Z")));
        assertThat(durationForFriends(hike)).isEqualTo(10800);
    }

    private JsonNode listed(UUID id, long since) throws Exception {
        return read(ask(a, "/api/v2/hikes?since=" + since)).get("hikes").valueStream()
                .filter(h -> h.get("id").asText().equals(id.toString())).findFirst().orElse(null);
    }

    /** The made hike's recording, as {@code of} has it, is the hiker's own hike's by now; a minute later. */
    private UUID ownWithTheFile(ObjectNode of) throws Exception {
        hike = file;
        put(whole("Made", -120));
        UUID own = UUID.randomUUID();
        read(p.putHike(a, own, of));
        assertThat(listed(hike, 0).get("line").isNull()).isTrue();
        clock.advance(60);
        return own;
    }

    /** True: the trim is newer than the made hike as it is stored; false: older. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aTrimOfTheMadeHikeReachesTheHikeThatTookItsFile(boolean newer) throws Exception {
        UUID own = ownWithTheFile(whole("My walk", -60));
        JsonNode before = listed(own, 0);
        long cursor = read(ask(a, "/api/v2/hikes")).get("next").asLong();

        ObjectNode trim = part("Trimmed", newer ? 0 : -400, MOVED);
        JsonNode made = put(trim);
        keepsItsMarks(made);
        assertThat(made.get("title").asText()).isEqualTo(newer ? "Trimmed" : "Made");

        JsonNode h = listed(own, cursor);
        isThePart(h);
        assertThat(h.get("title").asText()).isEqualTo("My walk");
        // By a millisecond and no more: an edit of it still waiting on a phone must not be the older of the two.
        assertThat(Instant.parse(h.get("updatedAt").asText())).isEqualTo(Instant.parse(before.get("updatedAt").asText()).plusMillis(1));
        friendsGetThePart(own);
        assertThat(durationForFriends(hike)).isEqualTo(7200);

        // The same again changes nothing there, and an app from before cannot bring the whole back.
        put(trim);
        assertThat(listed(own, 0).get("revision")).isEqualTo(h.get("revision"));
        isThePart(read(p.putHike(a, own, whole("My walk", 1))));

        // A later trim, inside that one, goes the same way.
        ObjectNode shorter = line(figures(body("Trimmed", newer ? 1 : -400, "2026-12-01T07:00:00Z"), 1000, 80, 3000, 3), file, 1000, "2026-12-01T07:00:00Z");
        ((ObjectNode) shorter.get("line")).putObject("part").putNull("from").put("to", "2026-12-01T07:00:00Z").put("movedAt", "2026-12-01T10:10:00Z");
        put(shorter);
        h = listed(own, 0);
        assertThat(h.get("line").get("line").get(0)).hasSize(21);
        assertThat(h.get("distanceM").asDouble()).isEqualTo(1000);
        assertThat(durationForFriends(own)).isEqualTo(3600);
        assertThat(durationForFriends(hike)).isEqualTo(3600);
    }

    /** The hike with the line was written this very moment: a millisecond later would be after now, so it keeps its own. */
    @Test
    void theHolderOfATrimIsNotStampedLaterThanNow() throws Exception {
        hike = file;
        put(whole("Made", -120));
        UUID own = UUID.randomUUID();
        JsonNode before = read(p.putHike(a, own, whole("My walk", 0)));
        assertThat(Instant.parse(before.get("updatedAt").asText())).isEqualTo(clock.instant());

        keepsItsMarks(put(part("Trimmed", 0, MOVED)));
        JsonNode h = listed(own, 0);
        isThePart(h);
        assertThat(h.get("updatedAt")).isEqualTo(before.get("updatedAt"));
        assertThat(h.get("revision").asLong()).isGreaterThan(before.get("revision").asLong());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aWiderLatePartDoesNotReachTheHolder(boolean newer) throws Exception {
        ObjectNode narrow = part("My walk", -60, MOVED);
        ((ObjectNode) narrow.get("line").get("part")).put("from", SIX);
        UUID own = ownWithTheFile(narrow);
        JsonNode before = listed(own, 0);
        long second = newer ? 0 : -400;
        ObjectNode laterTo = wholeAgain("Made", second, "2026-12-01T10:05:00Z");
        ((ObjectNode) laterTo.get("line").get("part")).put("from", SIX).put("to", NINE);
        ObjectNode noFrom = part("Made", second, "2026-12-01T10:06:00Z");
        ObjectNode noTo = wholeAgain("Made", second, "2026-12-01T10:07:00Z");
        ((ObjectNode) noTo.get("line").get("part")).put("from", SIX);
        // Inside it, but moved no later.
        ObjectNode earlier = part("Made", second, "2026-12-01T09:59:00Z");
        ((ObjectNode) earlier.get("line").get("part")).put("from", SIX);
        for (ObjectNode write : List.of(earlier, laterTo, noFrom, noTo)) {
            assertThat(put(write).get("line").isNull()).isTrue();
            assertThat(listed(own, 0)).isEqualTo(before);
        }
    }

    @Test
    void aTrimOfTheMadeHikeReachesTheHolderThoughTheMadeOneIsDeleted() throws Exception {
        UUID own = ownWithTheFile(whole("My walk", -60));
        put(body("Made", -30, NINE).put("deleted", true));
        assertThat(put(part("Made", 0, MOVED)).get("deleted").asBoolean()).isTrue();
        hasNoPart();
        isThePart(listed(own, 0));
        friendsGetThePart(own);
    }

    // A phone that has not heard of the hike's line

    private ObjectNode unheard(String title, long second, String visibility) {
        return body(title, second, NINE).put("visibility", visibility).put("knowsNoLine", true);
    }

    /** Another phone gave the hiker's own hike, private and without a line, the made hike's, and deleted that one. */
    private UUID made() throws Exception {
        UUID made = file;
        read(p.putHike(a, made, whole("Made", -120).put("visibility", "PRIVATE")));
        put(body("My walk", -100, NINE).put("visibility", "PRIVATE"));
        return made;
    }

    private void joined() throws Exception {
        UUID made = made();
        isTheWhole(put(whole("My walk", -90).put("visibility", "PRIVATE")));
        read(p.putHike(a, made, body("Made", -80, NINE).put("visibility", "PRIVATE").put("deleted", true)));
        theFileIsThere();
    }

    private void theFileIsThere() {
        assertThat(store.keys()).contains("tracks/" + owner + "/" + file + ".json.gz");
    }

    private void friendsGetNoLine() throws Exception {
        MockHttpServletResponse r = ask(b, "/api/v1/hikes/" + hike + "/shared").andReturn().getResponse();
        assertThat(r.getStatus() == 404 || json.readTree(r.getContentAsString()).get("line").isNull()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(longs = {0, -300})
    void aHikeIsNotDeletedByAPhoneThatHasNotHeardOfItsLine(long second) throws Exception {
        joined();
        JsonNode before = listed(hike, 0);
        JsonNode answer = put(unheard("", second, "PRIVATE").put("deleted", true));
        assertThat(answer).isEqualTo(before);
        isTheWhole(answer);
        assertThat(listed(hike, 0)).isEqualTo(before);
        theFileIsThere();

        // The hiker deletes it again, now with the line before them.
        assertThat(put(body("", 1, NINE).put("deleted", true)).get("deleted").asBoolean()).isTrue();
        assertThat(store.keys()).doesNotContain("tracks/" + owner + "/" + file + ".json.gz");
    }

    @ParameterizedTest
    @ValueSource(strings = {"FRIENDS", "PUBLIC"})
    void aHikeIsNotSharedByAPhoneThatHasNotHeardOfItsLine(String visibility) throws Exception {
        joined();
        jdbc.update("update hike set share_confirmed = false where id = ?", hike);
        JsonNode h = put(unheard("Shared", 0, visibility).put("shareConfirmed", true));
        isTheWhole(h);
        assertThat(h.get("visibility").asText()).isEqualTo("PRIVATE");
        assertThat(h.get("shareConfirmed").asBoolean()).isFalse();
        assertThat(h.get("title").asText()).isEqualTo("Shared");
        friendsGetNoLine();
        assertThat(read(ask(b, "/api/v1/friends/hikes")).get("hikes")).isEmpty();
        theFileIsThere();

        // Once it has heard, it shares as any phone does.
        assertThat(put(body("Shared", 1, NINE).put("visibility", visibility)).get("visibility").asText()).isEqualTo(visibility);
    }

    /** From a newer write and an older one. Naming the line says that the phone did know of it. */
    @ParameterizedTest
    @ValueSource(longs = {0, -300})
    void aLineIsNotRemovedByAPhoneThatHasNotHeardOfIt(long second) throws Exception {
        joined();
        isTheWhole(put(unheard("My walk", second, "PRIVATE").put("lineRemoved", true)));
        isTheWhole(put(unheard("My walk", second, "PRIVATE").put("lineRemoved", true).put("removedFileId", UUID.randomUUID().toString())));
        theFileIsThere();
        assertThat(put(unheard("My walk", second, "PRIVATE").put("lineRemoved", true).put("removedFileId", file.toString())).get("line").isNull()).isTrue();
    }

    @Test
    void aPhoneThatHasNotHeardOfTheLineMayStillShareTheHikeWithFewer() throws Exception {
        put(whole("Walk", -60).put("visibility", "PUBLIC"));
        assertThat(put(unheard("Walk", -50, "FRIENDS")).get("visibility").asText()).isEqualTo("FRIENDS");
        assertThat(put(unheard("Walk", -40, "PUBLIC")).get("visibility").asText()).isEqualTo("FRIENDS");
        JsonNode h = put(unheard("Walk", -30, "PRIVATE"));
        assertThat(h.get("visibility").asText()).isEqualTo("PRIVATE");
        isTheWhole(h);
    }

    @Test
    void aLineFromAnOlderWriteIsNotGivenToAHikeSharedMoreWidelySince() throws Exception {
        UUID made = made();
        // Nothing to protect yet: the share is taken.
        assertThat(put(unheard("Shared", -50, "FRIENDS").put("shareConfirmed", true)).get("visibility").asText()).isEqualTo("FRIENDS");
        JsonNode h = put(whole("My walk", -70).put("visibility", "PRIVATE"));
        assertThat(h.get("line").isNull()).isTrue();
        assertThat(h.get("visibility").asText()).isEqualTo("FRIENDS");
        assertThat(h.get("title").asText()).isEqualTo("Shared");
        friendsGetNoLine();
        // The made hike has not given it up.
        isTheWhole(listed(made, 0));
        theFileIsThere();

        // One that says it is shared as widely gives it, as before.
        isTheWhole(put(whole("My walk", -70)));
    }

    /** Its figures go with the line that is refused: those of the hike are of the part it keeps. */
    @Test
    void aHikeWithAPartKeepsItsFiguresWhenAnOlderWritesLineIsRefused() throws Exception {
        put(part("Walk", -60, MOVED));
        put(body("Walk", -50, NINE).put("lineRemoved", true));
        upload(file);
        keepsItsMarks(put(wholeAgain("Older", -70, "2026-12-01T10:05:00Z").put("visibility", "PRIVATE")));
    }

    @Test
    void aHikeWithAPartAndNoLineIsDeletedByAPhoneThatKnowsOfNone() throws Exception {
        put(part("Walk", -60, MOVED));
        put(body("Walk", -50, NINE).put("lineRemoved", true));
        assertThat(put(unheard("", -40, "PRIVATE").put("deleted", true)).get("deleted").asBoolean()).isTrue();
        hasNoPart();
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aWriteCannotBringALineAndKnowOfNone(boolean deleted) throws Exception {
        p.putHike(a, hike, whole("Walk", 0).put("knowsNoLine", true).put("deleted", deleted)).andExpect(status().isBadRequest());
        put(whole("Walk", 0).put("knowsNoLine", false));
    }

    /** The made hike was trimmed and lost its line, and no hike has the file: a third hike brings the whole of it. */
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aFileThatWasTrimmedIsNotTakenWholeThoughNoHikeHasIt(boolean newer) throws Exception {
        hike = file;
        put(part("Made", 0, MOVED));
        put(body("Made", 1, NINE).put("lineRemoved", true));
        upload(file);
        UUID third = UUID.randomUUID();
        clock.advance(60);
        read(p.putHike(a, third, body("Third", 0, NINE)));
        long second = newer ? 1 : -30;
        ObjectNode otherEnds = wholeAgain("Third", second, MOVED);
        for (ObjectNode write : List.of(whole("Third", second), wholeAgain("Third", second, "2026-12-01T09:59:00Z"), otherEnds)) {
            JsonNode h = read(p.putHike(a, third, write));
            assertThat(h.get("title").asText()).isEqualTo("Third");
            assertThat(h.get("line").isNull()).isTrue();
            // Nor its figures, which are the whole recording's.
            assertThat(h.get("distanceM").isNull()).isTrue();
            assertThat(read(ask(b, "/api/v1/hikes/" + third + "/shared")).get("line").isNull()).isTrue();

            // A hike new to the account has no times of it either: a friend is not told how long the whole recording took.
            UUID fresh = UUID.randomUUID();
            JsonNode n = read(p.putHike(a, fresh, write.deepCopy().put("title", "New")));
            assertThat(n.get("title").asText()).isEqualTo("New");
            for (String field : new String[] {"line", "part", "startedAt", "finishedAt", "distanceM", "ascentM", "movingS", "figuresMark"}) {
                assertThat(n.get(field).isNull()).as(field).isTrue();
            }
            // With no finish it is not yet a hike that was walked, so a friend is shown none of it.
            ask(b, "/api/v1/hikes/" + fresh + "/shared").andExpect(status().isNotFound());
            for (JsonNode listed : read(ask(b, "/api/v1/friends/hikes")).get("hikes")) {
                assertThat(listed.get("id").asText()).isNotEqualTo(fresh.toString());
            }
            // The hike that was there keeps the times it had, which were never a line's.
            assertThat(durationForFriends(third)).isEqualTo(10800);
        }
        // The very part is taken, and so is a later one.
        isThePart(read(p.putHike(a, third, part("Third", second, MOVED))));
        isTheWhole(read(p.putHike(a, third, wholeAgain("Third", second, "2026-12-01T10:05:00Z"))));
    }

    @Test
    void twoPartsMovedAtOneMomentAreNotMixed() throws Exception {
        put(part("Walk", 0, MOVED));
        for (long second : new long[] {1, -30}) {
            JsonNode h = put(wholeAgain("Changed", second, MOVED));
            assertThat(h.get("title").asText()).isEqualTo("Changed");
            isThePart(h);
        }
    }

    private double[][][] shared(String token) throws Exception {
        return json.convertValue(read(ask(token, "/api/v1/hikes/" + hike + "/shared")).get("line"), double[][][].class);
    }

    private void nothingOutside(JsonNode line) {
        double east = at(2001, 0)[0];
        for (JsonNode segment : line) {
            for (JsonNode point : segment) {
                assertThat(point.get(0).asDouble()).isLessThan(east);
            }
        }
        if (hideEnds) {
            assertThat(f.metresFrom(json.convertValue(line, double[][][].class), at(2000, 0))).isGreaterThan(300);
        }
    }

    private void figuresOfThePart(JsonNode h) {
        assertThat(h.get("durationS").asInt()).isEqualTo(7200);
        if (hideEnds) {
            assertThat(h.get("distanceM").asDouble()).isBetween(10.0, 1400.0);
        } else {
            assertThat(h.get("distanceM").asDouble()).isEqualTo(2000);
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void nothingOutsideThePartIsSentToOthers(boolean hideEnds) throws Exception {
        this.hideEnds = hideEnds;
        put(whole("Walk", 0));
        put(part("Walk", 1, MOVED));
        clock.advance(60);
        put(whole("Walk", 0));

        for (JsonNode h : new JsonNode[] {read(ask(b, "/api/v1/hikes/" + hike + "/shared")),
                read(ask(a, "/api/v1/hikes/" + hike + "/shared?asFriends=true"))}) {
            nothingOutside(h.get("line"));
            assertThat(h.get("bbox").get(2).asDouble()).isLessThan(at(2001, 0)[0]);
            figuresOfThePart(h);
        }
        nothingOutside(read(ask(a, "/api/v1/hikes/" + hike + "/as-friends")).get("line"));
        JsonNode listed = read(ask(b, "/api/v1/friends/hikes")).get("hikes").get(0);
        figuresOfThePart(listed);
        figuresOfThePart(read(ask(b, "/api/v1/people/" + owner + "/hikes")).get("hikes").get(0));
        assertThat(read(ask(b, "/api/v1/people/" + owner + "/profile")).get("stats").get("distanceM").asDouble())
                .isEqualTo(listed.get("distanceM").asDouble());

        // The picture the owner shares without the ends, whatever the hike says of them.
        JsonNode without = read(ask(a, "/api/v1/hikes/" + hike + "/without-ends"));
        this.hideEnds = true;
        nothingOutside(without.get("line"));
        figuresOfThePart(without);
    }

    /**
     * Where a photo was taken is given to others only for one taken inside the part: the way home may run along the part
     * itself, so how near the line a pin is says nothing of when it was dropped.
     */
    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void aPhotoOutsideThePartHasNoPinForOthers(boolean hideEnds) throws Exception {
        this.hideEnds = hideEnds;
        put(whole("Walk", 0));
        String seven = "2026-12-01T07:00:00Z";
        String after = "2026-12-01T08:30:00Z";
        UUID inside = f.photo(owner, hike, at(1000, 0), Instant.parse(seven));
        UUID nearTheEnd = f.photo(owner, hike, at(2040, 0), Instant.parse("2026-12-01T07:59:00Z"));
        UUID offTheLine = f.photo(owner, hike, at(2060, 0), Instant.parse(EIGHT));
        UUID wayHome = f.photo(owner, hike, at(2500, 0), Instant.parse(after));
        // On the part itself, walked again on the way back.
        UUID onTheWayBack = f.photo(owner, hike, at(1000, 0), Instant.parse(after));
        UUID besideTheWayBack = f.photo(owner, hike, at(1500, 30), Instant.parse("2026-12-01T08:50:00Z"));
        UUID noTime = f.photo(owner, hike, at(900, 0), null);
        UUID atTheMark = f.photo(owner, hike, at(1100, 0), Instant.parse(EIGHT));
        if (!hideEnds) {
            assertThat(pins(b)).isEqualTo(8);
        }

        put(part("Walk", 1, MOVED));
        Map<UUID, Boolean> pinned = new java.util.HashMap<>();
        for (JsonNode photo : read(ask(b, "/api/v1/hikes/" + hike + "/shared")).get("photos")) {
            pinned.put(UUID.fromString(photo.get("id").asText()), !photo.get("pin").isNull());
            assertThat(photo.get("takenAt").isNull()).isTrue();
        }
        assertThat(pinned).hasSize(8);
        // A hidden end may take any of these too: its circle is as much as 1,100 m wide of the end.
        if (!hideEnds) {
            assertThat(pinned.get(inside)).isTrue();
            assertThat(pinned.get(atTheMark)).isTrue();
            assertThat(pinned.get(nearTheEnd)).isTrue();
        }
        assertThat(pinned.get(nearTheEnd) && hideEnds).isFalse();
        for (UUID none : List.of(offTheLine, wayHome, onTheWayBack, besideTheWayBack, noTime)) {
            assertThat(pinned.get(none)).isFalse();
        }
        // As a friend gets it, for the owner who asks so; and all of them for the owner.
        assertThat(pinsOf(ask(a, "/api/v1/hikes/" + hike + "/shared?asFriends=true"))).isEqualTo((int) pinned.values().stream().filter(x -> x).count());
        assertThat(pins(a)).isEqualTo(8);

        // A start that was moved bounds it as the end does.
        put(between("Walk", 2, "2026-12-01T07:30:00Z", EIGHT, "2026-12-01T10:10:00Z"));
        assertThat(pins(b)).isEqualTo(hideEnds ? 0 : 1);
        assertThat(pins(a)).isEqualTo(8);
        // The whole again, by the hiker's own word: only a photo with no time has no place.
        put(wholeAgain("Walk", 3, "2026-12-01T10:20:00Z"));
        assertThat(pins(b)).isLessThanOrEqualTo(7);
        if (!hideEnds) {
            assertThat(pins(b)).isEqualTo(7);
        }
        for (JsonNode photo : read(ask(b, "/api/v1/hikes/" + hike + "/shared")).get("photos")) {
            assertThat(photo.get("pin").isNull() || !photo.get("id").asText().equals(noTime.toString())).isTrue();
        }
        assertThat(pins(a)).isEqualTo(8);
    }

    private int pinsOf(ResultActions asked) throws Exception {
        int n = 0;
        for (JsonNode photo : read(asked).get("photos")) {
            n += photo.get("pin").isNull() ? 0 : 1;
        }
        return n;
    }

    private int pins(String token) throws Exception {
        int n = 0;
        for (JsonNode photo : read(ask(token, "/api/v1/hikes/" + hike + "/shared")).get("photos")) {
            n += photo.get("pin").isNull() ? 0 : 1;
        }
        return n;
    }

    private boolean endZoneCovers(double[] point) {
        return jdbc.queryForObject("select ST_DWithin(z.centre, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, z.radius_m)"
                + " from hike h join hide_zone z on z.id = h.end_zone_id where h.id = ?", Boolean.class, point[0], point[1], hike);
    }

    @Test
    void theZonesAreAtTheMarks() throws Exception {
        hideEnds = true;
        put(whole("Walk", 0));
        assertThat(endZoneCovers(at(3000, 0))).isTrue();
        put(part("Walk", 1, MOVED));
        assertThat(endZoneCovers(at(2000, 0))).isTrue();
        assertThat(endZoneCovers(at(3000, 0))).isFalse();
    }

    private void hut(String id, double eastM) {
        double[] at = at(eastM, 0);
        jdbc.update("insert into landmark (id, region, name, kind, location, updated_at)"
                + " values (?, 'cape-town', ?, 'hut', ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, now())", id, id, at[0], at[1]);
    }

    @Test
    void aPlacePassedOnlyOutsideThePartIsTickedNoMore() throws Exception {
        hut("cape-town/near", 1000);
        hut("cape-town/unticked", 1500);
        hut("cape-town/way-home", 2800);
        put(whole("Walk", 0));
        assertThat(v.tickedBy(hike)).containsExactly("cape-town/near", "cape-town/unticked", "cape-town/way-home");
        v.untick(a, v.visitOf(hike, "cape-town/unticked"), "cape-town/unticked", clock.instant());

        put(part("Walk", 1, MOVED));
        assertThat(v.tickedBy(hike)).containsExactly("cape-town/near");
    }

    @Test
    void theMapPictureOfTheWholeIsGone() throws Exception {
        put(whole("Walk", 0));
        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(960, 720, BufferedImage.TYPE_INT_RGB), "jpg", jpeg);
        String stamp = read(ask(a, "/api/v1/hikes/" + hike + "/as-friends")).get("stamp").asText();
        mvc.perform(multipart(HttpMethod.PUT, "/api/v1/hikes/" + hike + "/map-picture")
                        .file(new MockMultipartFile("image", "map", "image/jpeg", jpeg.toByteArray()))
                        .part(new MockPart("stamp", stamp.getBytes())).header("Authorization", "Bearer " + a))
                .andExpect(status().isNoContent());
        URI old = URI.create(read(ask(b, "/api/v1/hikes/" + hike + "/shared")).get("mapPicture").get("url").asText());
        mvc.perform(get(old)).andExpect(status().isOk());

        assertThat(put(part("Walk", 1, MOVED)).get("mapPictureCurrent").asBoolean()).isFalse();
        mvc.perform(get(old)).andExpect(status().isNotFound());
        ask(b, "/api/v1/hikes/" + hike + "/map-picture/file").andExpect(status().isNotFound());
        assertThat(read(ask(b, "/api/v1/hikes/" + hike + "/shared")).get("mapPicture").isNull()).isTrue();
    }

    @Test
    void onlyTheOwnerGetsTheWholeFile() throws Exception {
        put(whole("Walk", 0));
        put(part("Walk", 1, MOVED));
        ask(b, "/api/v2/hikes/" + hike + "/line/file").andExpect(status().isNotFound());
        ask(a, "/api/v2/hikes/" + hike + "/line/file").andExpect(status().isOk());
    }

    @Test
    void anAccountDeletedLeavesNoPart() throws Exception {
        jdbc.update("insert into route (id, title, area, updated_at) values ('r-part', 'R', '{Cape Town}', now())");
        ObjectNode reviewed = part("Walk", 0, MOVED).put("routeId", "r-part");
        reviewed.putObject("review").put("enjoyment", 4);
        put(reviewed);
        mvc.perform(post("/api/v1/me/deletion").header("Authorization", "Bearer " + a).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("password", "correct-horse", "removeContributions", false))))
                .andExpect(status().isNoContent());
        hasNoPart();
        assertThat(jdbc.queryForObject("select line is null from hike where id = ?", Boolean.class, hike)).isTrue();
    }
}
