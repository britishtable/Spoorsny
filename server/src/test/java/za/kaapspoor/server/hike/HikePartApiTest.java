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
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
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
        assertThat(first.get("line").has("part")).isTrue();
        assertThat(first.get("line").get("part").isNull()).isTrue();

        isThePart(put(part("Walk", 1, MOVED)));

        JsonNode sent = read(ask(a, "/api/v2/hikes")).get("hikes").get(0);
        isThePart(sent);
        assertThat(sent.get("line").get("part").get("movedAt").asText()).isEqualTo(MOVED);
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
    void aLineRemovedOrAHikeDeletedHasNoPart() throws Exception {
        put(part("Walk", 0, MOVED));
        JsonNode h = put(body("Walk", 1, NINE).put("lineRemoved", true));
        assertThat(h.get("line").isNull()).isTrue();
        assertThat(h.get("finishedAt").asText()).isEqualTo(NINE);
        assertThat(h.get("distanceM").asDouble()).isEqualTo(2000);
        hasNoPart();

        file = upload();
        isThePart(put(part("Walk", 2, MOVED)));
        put(body("Walk", 3, NINE).put("deleted", true));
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
        put(whole("Walk", 1));
        // Figures sent with the removal of another line are not of this one, however well measured.
        ObjectNode other = figures(body("Walk", 2, NINE), 2500, 200, 9000, 203);
        isTheWhole(put(other.put("lineRemoved", true).put("removedFileId", UUID.randomUUID().toString())));
        assertThat(put(body("Walk", 3, NINE).put("lineRemoved", true)).get("line").isNull()).isTrue();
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

    @Test
    void aPhotoOutsideThePartHasNoPinForOthers() throws Exception {
        put(whole("Walk", 0));
        f.photo(owner, hike, at(1000, 0), 200);
        f.photo(owner, hike, at(2500, 0), 100);
        assertThat(pins(b)).isEqualTo(2);
        put(part("Walk", 1, MOVED));
        JsonNode photos = read(ask(b, "/api/v1/hikes/" + hike + "/shared")).get("photos");
        assertThat(photos).hasSize(2);
        assertThat(photos.get(0).get("pin").get(0).asDouble()).isCloseTo(at(1000, 0)[0], within(1e-6));
        assertThat(photos.get(1).get("pin").isNull()).isTrue();
        assertThat(pins(a)).isEqualTo(2);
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
