package za.kaapspoor.server.hikemap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.hike.ShareFixtures.run;
import static za.kaapspoor.server.hike.ShareFixtures.wkt;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.account.ClaimedAccount;
import za.kaapspoor.server.hike.ShareFixtures;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;
import za.kaapspoor.server.media.MediaSweep;
import za.kaapspoor.server.photo.PhotoFixtures;

/** The kept picture of a finished hike's map: shown only while it is of the very line the hike's friends get. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class MapPictureApiTest {

    static final String A = "a@example.com";
    static final String B = "b@example.com";
    static final String C = "c@example.com";
    static final byte[] JPEG = jpeg(960, 720);

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;
    @Autowired MediaSweep sweep;
    @Autowired ClaimedAccount claimed;
    @Autowired PlatformTransactionManager transactions;

    PhotoFixtures p;
    ShareFixtures f;
    String a;
    String b;
    String c;
    UUID owner;
    UUID friend;
    UUID track;
    UUID hike;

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
        f.befriend(owner, friend);
        track = f.track(owner, wkt(run(0, 0, 0, 3000, 50)));
        hike = UUID.randomUUID();
        write(body(true)).andExpect(status().isOk());
    }

    @AfterEach
    void wipe() {
        store.failing = false;
        TestData.wipe(jdbc);
        store.keys().forEach(store::delete);
    }

    static byte[] jpeg(int width, int height) {
        return encoded(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), 0.75f, false);
    }

    static byte[] encoded(BufferedImage image, float quality, boolean progressive) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
            var how = writer.getDefaultWriteParam();
            how.setCompressionMode(javax.imageio.ImageWriteParam.MODE_EXPLICIT);
            how.setCompressionQuality(quality);
            how.setProgressiveMode(progressive ? javax.imageio.ImageWriteParam.MODE_DEFAULT : javax.imageio.ImageWriteParam.MODE_DISABLED);
            try (var to = ImageIO.createImageOutputStream(out)) {
                writer.setOutput(to);
                writer.write(null, new javax.imageio.IIOImage(image, null, null), how);
            }
            writer.dispose();
            return out.toByteArray();
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    /** A true JPEG of noise, of exactly so many bytes: the last few thousand are a comment in its header. */
    static byte[] jpegOf(int bytes) {
        java.util.Random random = new java.util.Random(1);
        for (int height = 1280; height > 0; height -= 8) {
            BufferedImage noise = new BufferedImage(960, height, BufferedImage.TYPE_INT_RGB);
            for (int y = 0; y < height; y++) {
                for (int x = 0; x < 960; x++) {
                    noise.setRGB(x, y, random.nextInt());
                }
            }
            byte[] made = encoded(noise, 0.9f, false);
            int comment = bytes - made.length;
            if (comment >= 4 && comment < 60_000) {
                byte[] out = new byte[bytes];
                System.arraycopy(made, 0, out, 0, 2);
                out[2] = (byte) 0xFF;
                out[3] = (byte) 0xFE;
                out[4] = (byte) (comment - 2 >> 8);
                out[5] = (byte) (comment - 2);
                System.arraycopy(made, 2, out, 2 + comment, made.length - 2);
                return out;
            }
        }
        throw new IllegalStateException("No JPEG of that size");
    }

    /** The hike as the app writes it, each time a second later than the last. */
    private ObjectNode body(boolean hideEnds) {
        clock.advance(1);
        ObjectNode n = p.hikeBody("FRIENDS", clock.instant(), true);
        n.put("trackId", track.toString()).put("hideEnds", hideEnds);
        return n;
    }

    private ResultActions write(ObjectNode body) throws Exception {
        return p.putHike(a, hike, body);
    }

    private JsonNode read(ResultActions r) throws Exception {
        return json.readTree(r.andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private ResultActions ask(String token, String path) throws Exception {
        return mvc.perform(get("/api/v1" + path).header("Authorization", "Bearer " + token));
    }

    private String stamp() throws Exception {
        JsonNode stamp = read(ask(a, "/hikes/" + hike + "/as-friends")).get("stamp");
        return stamp.isNull() ? null : stamp.asText();
    }

    private ResultActions send(String token, UUID id, byte[] image, String stamp) throws Exception {
        var request = multipart(HttpMethod.PUT, "/api/v1/hikes/" + id + "/map-picture")
                .file(new MockMultipartFile("image", "map", "image/jpeg", image));
        if (stamp != null) {
            request.part(new MockPart("stamp", stamp.getBytes()));
        }
        return mvc.perform(request.header("Authorization", "Bearer " + token));
    }

    /** Uploads a picture of the line as it stands; returns the link a friend is given to it. */
    private String pictured() throws Exception {
        send(a, hike, JPEG, stamp()).andExpect(status().isNoContent());
        return sharedPicture(b).get("url").asText();
    }

    private JsonNode sharedPicture(String token) throws Exception {
        return read(ask(token, "/hikes/" + hike + "/shared")).get("mapPicture");
    }

    private JsonNode listed() throws Exception {
        return read(ask(b, "/friends/hikes")).get("hikes").get(0);
    }

    private JsonNode mine() throws Exception {
        JsonNode hikes = read(ask(a, "/hikes?since=0")).get("hikes");
        assertThat(hikes).hasSize(1);
        return hikes.get(0);
    }

    private MockHttpServletResponse open(String url) throws Exception {
        return mvc.perform(get(URI.create(url))).andReturn().getResponse();
    }

    private int byToken(String token) throws Exception {
        return ask(token, "/hikes/" + hike + "/map-picture/file").andReturn().getResponse().getStatus();
    }

    private List<String> files() {
        return store.keys().stream().filter(k -> k.startsWith("maps/")).toList();
    }

    private int rows() {
        return jdbc.queryForObject("select count(*) from hike_map_picture", Integer.class);
    }

    /** Nobody is told of a picture or given one, not by its old address and not the owner either. */
    private void gone(String oldUrl) throws Exception {
        assertThat(open(oldUrl).getStatus()).isEqualTo(404);
        assertThat(byToken(b)).isEqualTo(404);
        assertThat(byToken(a)).isEqualTo(404);
        assertThat(listed().get("mapPicture").isNull()).isTrue();
        assertThat(sharedPicture(b).isNull()).isTrue();
        assertThat(sharedPicture(a).isNull()).isTrue();
        assertThat(mine().get("mapPictureCurrent").asBoolean()).isFalse();
    }

    private ObjectNode trackBody(List<double[]> line) {
        clock.advance(1);
        ObjectNode n = json.createObjectNode();
        n.put("name", "A walk").put("source", "RECORDED").put("addedAt", clock.instant().toString())
                .put("distanceM", 12400).put("updatedAt", clock.instant().toString()).put("deleted", false);
        ArrayNode segment = n.putArray("line").addArray();
        line.forEach(at -> segment.addArray().add(at[0]).add(at[1]));
        return n;
    }

    private void writeTrack(ObjectNode body) throws Exception {
        store.put("tracks/" + owner + "/" + track + ".json.gz", 10, Instant.now());
        mvc.perform(put("/api/v1/tracks/" + track).header("Authorization", "Bearer " + a)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().isOk());
    }

    // The stamp

    @Test
    void theStampStaysWhileTheLineFriendsGetDoesAndChangesWithIt() throws Exception {
        String hidden = stamp();
        assertThat(hidden).isNotBlank().isEqualTo(stamp());
        write(body(true).put("title", "Another name")).andExpect(status().isOk());
        assertThat(stamp()).isEqualTo(hidden);

        write(body(false)).andExpect(status().isOk());
        String whole = stamp();
        assertThat(whole).isNotBlank().isNotEqualTo(hidden);
        write(body(true)).andExpect(status().isOk());
        assertThat(stamp()).isEqualTo(hidden);

        // The far end only, inside its hidden zone or out of it: the middle of the line moves.
        List<double[]> line = run(0, 0, 0, 3000, 50);
        line.set(30, ShareFixtures.at(20, 1500));
        writeTrack(trackBody(line));
        assertThat(stamp()).isNotBlank().isNotEqualTo(hidden);
    }

    @Test
    void theStampChangesWithTheZoneTheLineIsCutAt() throws Exception {
        String before = stamp();
        String url = pictured();
        jdbc.update("update hide_zone set radius_m = 900 where id = (select start_zone_id from track where id = ?)", track);
        assertThat(stamp()).isNotEqualTo(before);
        gone(url);
    }

    @Test
    void aLineThatIsAllHiddenHasNoStampAndTakesNoPicture() throws Exception {
        String old = stamp();
        jdbc.update("update track set line = ST_GeogFromText(?) where id = ?", wkt(run(0, 0, 0, 400, 50)), track);
        assertThat(stamp()).isNull();
        for (String s : new String[] {old, "null", ""}) {
            assertThat(send(a, hike, JPEG, s).andReturn().getResponse().getStatus()).isIn(400, 409);
        }
        assertThat(files()).isEmpty();
        assertThat(listed().get("mapPicture").isNull()).isTrue();
    }

    @Test
    void aHikeLoggedByHandTakesNoPicture() throws Exception {
        UUID byHand = f.byHand(owner, "FRIENDS", null, true);
        send(a, byHand, JPEG, stamp()).andExpect(status().isConflict());
        JsonNode h = read(ask(b, "/hikes/" + byHand + "/shared"));
        assertThat(h.get("mapPicture").isNull()).isTrue();
        assertThat(h.get("routeFirst").asBoolean()).isFalse();
    }

    /** What a picture is drawn from is what a friend's phone is sent, whichever way "hide the ends" stands. */
    @Test
    void theOwnerReadsTheLineExactlyAsFriendsGetIt() throws Exception {
        for (boolean hide : new boolean[] {true, false}) {
            write(body(hide)).andExpect(status().isOk());
            JsonNode mine = read(ask(a, "/hikes/" + hike + "/as-friends"));
            assertThat(mine.get("line")).isEqualTo(read(ask(b, "/hikes/" + hike + "/shared")).get("line"));
            JsonNode whole = read(ask(a, "/hikes/" + hike + "/shared")).get("line");
            assertThat(whole.get(0)).hasSize(61);
            if (hide) {
                assertThat(mine.get("line")).hasSize(1);
                assertThat(mine.get("line").get(0).size()).isBetween(2, 45);
                assertThat(mine.get("line").get(0).get(0)).isNotEqualTo(whole.get(0).get(0));
            } else {
                assertThat(mine.get("line")).isEqualTo(whole);
            }
            assertThat(mine.get("stamp").asText()).hasSize(64);
        }
        ask(b, "/hikes/" + hike + "/as-friends").andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/hikes/" + hike + "/as-friends")).andExpect(status().isUnauthorized());
        assertThat(read(ask(a, "/hikes/" + hike + "/without-ends")).has("stamp")).isFalse();
        write(body(true).put("deleted", true)).andExpect(status().isOk());
        ask(a, "/hikes/" + hike + "/as-friends").andExpect(status().isNotFound());
    }

    @Test
    void aShortWalkWithItsEndsShownHasAPictureUntilTheyAreHidden() throws Exception {
        jdbc.update("update track set line = ST_GeogFromText(?) where id = ?", wkt(run(0, 0, 0, 400, 50)), track);
        write(body(false)).andExpect(status().isOk());
        String url = pictured();
        assertThat(open(url).getStatus()).isEqualTo(200);
        write(body(true)).andExpect(status().isOk());
        gone(url);
        JsonNode nothing = read(ask(a, "/hikes/" + hike + "/as-friends"));
        assertThat(nothing.get("line").isNull()).isTrue();
        assertThat(nothing.get("stamp").isNull()).isTrue();
    }

    // Keeping and showing

    @Test
    void aFriendIsShownThePictureInTheListOnAProfileAndOnTheHike() throws Exception {
        String url = pictured();
        for (JsonNode picture : List.of(sharedPicture(b), listed().get("mapPicture"), sharedPicture(a),
                read(ask(b, "/people/" + owner + "/hikes")).get("hikes").get(0).get("mapPicture"))) {
            assertThat(picture.get("width").asInt()).isEqualTo(960);
            assertThat(picture.get("height").asInt()).isEqualTo(720);
            assertThat(open(picture.get("url").asText()).getContentAsByteArray()).isEqualTo(JPEG);
        }
        assertThat(url).startsWith("https://api.test/api/v1/hikes/" + hike + "/map-picture/shared/")
                .doesNotContain(owner.toString()).doesNotContain(friend.toString()).doesNotContain(stamp());
        MockHttpServletResponse file = open(url);
        assertThat(file.getContentType()).isEqualTo("image/jpeg");
        assertThat(file.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(file.getHeaderNames()).noneMatch(h -> h.equalsIgnoreCase("Last-Modified") || h.equalsIgnoreCase("ETag"));
        assertThat(byToken(a)).isEqualTo(200);
        assertThat(byToken(b)).isEqualTo(200);
        assertThat(mine().get("mapPictureCurrent").asBoolean()).isTrue();
    }

    @Test
    void itIsNotAPhoto() throws Exception {
        p.photo(a, A, hike, clock.instant(), 5000, 700);
        long bytes = read(ask(a, "/me")).get("photoBytes").asLong();
        pictured();
        assertThat(listed().get("photoCount").asInt()).isEqualTo(1);
        assertThat(listed().get("firstPhotos")).hasSize(1);
        assertThat(read(ask(b, "/hikes/" + hike + "/shared")).get("photos")).hasSize(1);
        assertThat(p.feed(a, "?since=0").get("photos")).hasSize(1);
        assertThat(read(ask(a, "/me")).get("photoBytes").asLong()).isEqualTo(bytes);
    }

    @Test
    void aNewPictureReplacesTheOneBeforeItAndItsFile() throws Exception {
        String url = pictured();
        String file = files().get(0);
        byte[] second = jpeg(480, 360);
        send(a, hike, second, stamp()).andExpect(status().isNoContent());
        assertThat(files()).hasSize(1).doesNotContain(file);
        assertThat(open(url).getStatus()).isEqualTo(404);
        assertThat(sharedPicture(b).get("width").asInt()).isEqualTo(480);
        assertThat(open(sharedPicture(b).get("url").asText()).getContentAsByteArray()).isEqualTo(second);
        assertThat(rows()).isEqualTo(1);
    }

    @Test
    void whileAnotherPictureIsLookedAtOneIsToldToComeBack() throws Exception {
        String stamp = stamp();
        PictureFile.ONE_AT_A_TIME.acquire();
        try {
            send(a, hike, JPEG, stamp).andExpect(status().isServiceUnavailable()).andExpect(header().string("Retry-After", "30"));
        } finally {
            PictureFile.ONE_AT_A_TIME.release();
        }
        assertThat(files()).isEmpty();
        send(a, hike, JPEG, stamp).andExpect(status().isNoContent());
    }

    @Test
    void theOwnersPhonesAreToldWhenAPictureComesAndGoes() throws Exception {
        long before = mine().get("revision").asLong();
        pictured();
        JsonNode with = read(ask(a, "/hikes?since=" + before)).get("hikes");
        assertThat(with).hasSize(1);
        assertThat(with.get(0).get("mapPictureCurrent").asBoolean()).isTrue();
        writeTrack(trackBody(run(0, 0, 0, 4000, 50)));
        JsonNode without = read(ask(a, "/hikes?since=" + with.get(0).get("revision").asLong())).get("hikes");
        assertThat(without).hasSize(1);
        assertThat(without.get(0).get("mapPictureCurrent").asBoolean()).isFalse();
    }

    // What is refused

    @Test
    void aStampThatIsNotTheHikesNowIsRefused() throws Exception {
        String old = stamp();
        write(body(false)).andExpect(status().isOk());
        send(a, hike, JPEG, old).andExpect(status().isConflict());
        send(a, hike, JPEG, "nonsense").andExpect(status().isConflict());
        send(a, hike, JPEG, null).andExpect(status().isBadRequest());
        assertThat(files()).isEmpty();
        assertThat(rows()).isZero();
    }

    @Test
    void aRefusedPictureLeavesTheOneInPlace() throws Exception {
        String url = pictured();
        send(a, hike, JPEG, "nonsense").andExpect(status().isConflict());
        send(a, hike, "<svg/>".getBytes(), stamp()).andExpect(status().isBadRequest());
        assertThat(open(url).getStatus()).isEqualTo(200);
    }

    @Test
    void onlyASmallJpegIsTaken() throws Exception {
        String stamp = stamp();
        send(a, hike, new byte[0], stamp).andExpect(status().isBadRequest());
        send(a, hike, "<html>hello</html>".getBytes(), stamp).andExpect(status().isBadRequest());
        send(a, hike, Arrays.copyOf(JPEG, 10), stamp).andExpect(status().isBadRequest());
        send(a, hike, jpeg(1281, 10), stamp).andExpect(status().isBadRequest());
        send(a, hike, jpegOf(1_000_001), stamp).andExpect(status().isBadRequest());
        send(a, hike, Arrays.copyOf(JPEG, JPEG.length + 1), stamp).andExpect(status().isBadRequest());
        send(a, hike, Arrays.copyOf(JPEG, JPEG.length - 200), stamp).andExpect(status().isBadRequest());
        assertThat(files()).isEmpty();
        send(a, hike, jpegOf(1_000_000), stamp).andExpect(status().isNoContent());
    }

    @Test
    void onlyTheHikesOwnerMaySendOneAndOnlyOnceVerified() throws Exception {
        String stamp = stamp();
        send(b, hike, JPEG, stamp).andExpect(status().isNotFound());
        send(a, UUID.randomUUID(), JPEG, stamp).andExpect(status().isNotFound());
        mvc.perform(multipart(HttpMethod.PUT, "/api/v1/hikes/" + hike + "/map-picture")
                .file(new MockMultipartFile("image", JPEG))).andExpect(status().isUnauthorized());
        jdbc.update("update app_user set email_verified = false where id = ?", owner);
        send(a, hike, JPEG, stamp).andExpect(status().isForbidden());
        assertThat(files()).isEmpty();
    }

    @Test
    void whoeverMayNotSeeTheHikeGets404() throws Exception {
        String url = pictured();
        assertThat(byToken(c)).isEqualTo(404);
        mvc.perform(get("/api/v1/hikes/" + hike + "/map-picture/file")).andExpect(status().isUnauthorized());
        f.block(owner, friend);
        assertThat(byToken(b)).isEqualTo(404);
        assertThat(open(url).getStatus()).isEqualTo(404);
        jdbc.update("delete from user_block");
        assertThat(open(url).getStatus()).isEqualTo(200);
        jdbc.update("update hike set visibility = 'PRIVATE' where id = ?", hike);
        assertThat(byToken(b)).isEqualTo(404);
        assertThat(open(url).getStatus()).isEqualTo(404);
        assertThat(byToken(a)).isEqualTo(200);
    }

    @Test
    void aLinkWorksForAnHourAndAChangedOneNotAtAll() throws Exception {
        String url = pictured();
        assertThat(open(url.replaceFirst("expires=\\d+", "expires=9999999999")).getStatus()).isEqualTo(404);
        assertThat(open(url.replaceFirst("reader=.*", "reader=" + friend)).getStatus()).isEqualTo(404);
        assertThat(open(url.replace(hike.toString(), UUID.randomUUID().toString())).getStatus()).isEqualTo(404);
        clock.advance(3590);
        assertThat(open(url).getStatus()).isEqualTo(200);
        clock.advance(20);
        assertThat(open(url).getStatus()).isEqualTo(404);
    }

    @Test
    void anAccountKeepsOnlySoManyBytesOfThem() throws Exception {
        UUID other = f.hike(owner, "FRIENDS", null);
        String keep = "insert into hike_map_picture (hike_id, user_id, file_id, stamp, content_type, width, height, bytes, received_at)"
                + " values (?, ?, ?, 'x', 'image/jpeg', 1, 1, ?, now())";
        jdbc.update(keep, other, owner, UUID.randomUUID(), 300_000_000L - JPEG.length + 1);
        send(a, hike, JPEG, stamp()).andExpect(status().isConflict());
        assertThat(files()).isEmpty();
        jdbc.update("update hike_map_picture set bytes = bytes - 1");
        send(a, hike, JPEG, stamp()).andExpect(status().isNoContent());
        // A new one in place of the hike's own takes no more room.
        send(a, hike, JPEG, stamp()).andExpect(status().isNoContent());
        assertThat(files()).hasSize(1);
    }

    @Test
    void aPictureWhoseFileStorageHasLostIsForgottenSoThatItIsDrawnAgain() throws Exception {
        String url = pictured();
        long before = mine().get("revision").asLong();
        files().forEach(store::delete);
        assertThat(open(url).getStatus()).isEqualTo(404);
        gone(url);
        assertThat(rows()).isZero();
        assertThat(mine().get("revision").asLong()).isGreaterThan(before);
        assertThat(open(pictured()).getStatus()).isEqualTo(200);
    }

    @Test
    void aFriendWhoIsRemovedAndAHikeAnAdminHidStopIt() throws Exception {
        String url = pictured();
        jdbc.update("update hike set hidden_at = now() where id = ?", hike);
        assertThat(open(url).getStatus()).isEqualTo(404);
        assertThat(byToken(b)).isEqualTo(404);
        assertThat(read(ask(b, "/friends/hikes")).get("hikes")).isEmpty();
        assertThat(byToken(a)).isEqualTo(200);
        jdbc.update("update hike set hidden_at = null where id = ?", hike);
        assertThat(open(url).getStatus()).isEqualTo(200);

        mvc.perform(delete("/api/v1/friends/" + friend).header("Authorization", "Bearer " + a)).andExpect(status().is2xxSuccessful());
        assertThat(open(url).getStatus()).isEqualTo(404);
        assertThat(byToken(b)).isEqualTo(404);
    }

    @Test
    void itGoesWhenTheAccountIsClaimedByItsRealOwner() throws Exception {
        String url = pictured();
        new TransactionTemplate(transactions).executeWithoutResult(tx -> claimed.dropWhatOthersCanReach(owner, "Sam"));
        assertThat(rows()).isZero();
        assertThat(files()).isEmpty();
        assertThat(open(url).getStatus()).isEqualTo(404);
    }

    // Stale

    @Test
    void hidingTheEndsStopsTheOldPictureAtOnceAndForGood() throws Exception {
        write(body(false)).andExpect(status().isOk());
        String url = pictured();
        JsonNode saved = read(write(body(true)));
        assertThat(saved.get("mapPictureCurrent").asBoolean()).isFalse();
        gone(url);
        assertThat(files()).isEmpty();
        assertThat(rows()).isZero();

        // A new picture does not bring the old address back, and nor does showing the ends again.
        pictured();
        assertThat(open(url).getStatus()).isEqualTo(404);
        write(body(false)).andExpect(status().isOk());
        gone(url);
    }

    @Test
    void itStopsHoweverTheHikeOrItsTrackIsWritten() throws Exception {
        for (String change : new String[] {
            "update hike set hide_ends = not hide_ends",
            "update hike set track_id = null",
            "update track set line = ST_Multi(ST_Reverse(line::geometry))::geography",
            "update track set start_zone_id = null",
            "update track set deleted_at = now()",
            "delete from track",
        }) {
            String url = pictured();
            jdbc.update(change);
            gone(url);
            // Put back as it was, for the next.
            jdbc.update("delete from hike_map_picture");
            jdbc.update("delete from track");
            track = f.track(owner, wkt(run(0, 0, 0, 3000, 50)));
            write(body(true)).andExpect(status().isOk());
        }
    }

    @Test
    void theStampIsAskedAgainAsTheFileIsOpened() throws Exception {
        String url = pictured();
        long before = mine().get("revision").asLong();
        // As it would stand if the way a line is cut had changed under it.
        jdbc.update("update hike_map_picture set stamp = 'of another line'");
        assertThat(open(url).getStatus()).isEqualTo(404);
        gone(url);
        assertThat(rows()).isZero();
        assertThat(files()).isEmpty();
        assertThat(mine().get("revision").asLong()).isGreaterThan(before);
    }

    @Test
    void aNewLineOrNoLineStopsIt() throws Exception {
        String url = pictured();
        writeTrack(trackBody(run(0, 0, 0, 4000, 50)));
        gone(url);
        assertThat(files()).isEmpty();

        String next = pictured();
        ObjectNode del = trackBody(run(0, 0, 0, 4000, 50));
        writeTrack(del.put("deleted", true));
        gone(next);
        assertThat(files()).isEmpty();
        assertThat(rows()).isZero();
    }

    @Test
    void takingTheTrackOffTheHikeStopsIt() throws Exception {
        String url = pictured();
        ObjectNode body = body(true);
        body.putNull("trackId");
        write(body).andExpect(status().isOk());
        gone(url);
        assertThat(files()).isEmpty();
    }

    @Test
    void aTrackThatIsOnlyRenamedKeepsIt() throws Exception {
        writeTrack(trackBody(run(0, 0, 0, 3000, 50)));
        String url = pictured();
        writeTrack(trackBody(run(0, 0, 0, 3000, 50)).put("name", "Another name"));
        assertThat(open(url).getStatus()).isEqualTo(200);
        assertThat(mine().get("mapPictureCurrent").asBoolean()).isTrue();
    }

    // Deleting

    @Test
    void itGoesWithTheHikeAndSoDoesItsFile() throws Exception {
        String url = pictured();
        write(body(true).put("deleted", true)).andExpect(status().isOk());
        assertThat(open(url).getStatus()).isEqualTo(404);
        assertThat(byToken(a)).isEqualTo(404);
        assertThat(files()).isEmpty();
        assertThat(rows()).isZero();
        send(a, hike, JPEG, "any").andExpect(status().isNotFound());
    }

    @Test
    void itGoesWithTheAccountWhateverStays() throws Exception {
        write(((ObjectNode) body(true).set("review", json.createObjectNode().put("enjoyment", 4)))).andExpect(status().isOk());
        String url = pictured();
        mvc.perform(post("/api/v1/me/deletion").header("Authorization", "Bearer " + a).contentType(MediaType.APPLICATION_JSON)
                .content("{\"password\":\"correct-horse\",\"removeContributions\":false}")).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("select count(*) from hike", Integer.class)).isEqualTo(1);
        assertThat(open(url).getStatus()).isEqualTo(404);
        assertThat(files()).isEmpty();
        assertThat(rows()).isZero();
    }

    @Test
    void theSweepTakesAFileStorageWouldNotDeleteAndLeavesACurrentOne() throws Exception {
        pictured();
        String live = files().get(0);
        UUID stranger = f.user("Other");
        String orphan = "maps/" + stranger + "/" + UUID.randomUUID();
        store.put(orphan, 10, clock.instant().minus(Duration.ofHours(25)));
        store.put(live, 10, clock.instant().minus(Duration.ofHours(25)));
        assertThat(sweep.sweep()).isEqualTo(1);
        assertThat(files()).containsExactly(live);

        store.failing = true;
        write(body(false)).andExpect(status().isOk());
        store.failing = false;
        assertThat(files()).containsExactly(live);
        assertThat(sweep.sweep()).isEqualTo(1);
        assertThat(files()).isEmpty();
    }

    // The route first

    @Test
    void anOlderAppsWriteKeepsRouteFirstAndThePicture() throws Exception {
        assertThat(mine().get("routeFirst").asBoolean()).isFalse();
        assertThat(read(write(body(true).put("routeFirst", true))).get("routeFirst").asBoolean()).isTrue();
        String url = pictured();
        JsonNode saved = read(write(body(true).put("title", "Another name")));
        assertThat(saved.get("routeFirst").asBoolean()).isTrue();
        assertThat(saved.get("mapPictureCurrent").asBoolean()).isTrue();
        assertThat(listed().get("routeFirst").asBoolean()).isTrue();
        assertThat(read(ask(b, "/hikes/" + hike + "/shared")).get("routeFirst").asBoolean()).isTrue();
        // One from before titles and tracks were sent.
        clock.advance(1);
        ObjectNode oldest = p.hikeBody("FRIENDS", clock.instant(), true);
        oldest.remove("title");
        oldest.put("routeId", (String) null);
        jdbc.update("insert into route (id, title, area, updated_at) values ('map-r', 'R', '{Cape Town}', now()) on conflict do nothing");
        assertThat(read(write(oldest.put("routeId", "map-r"))).get("routeFirst").asBoolean()).isTrue();
        assertThat(open(url).getStatus()).isEqualTo(200);
        assertThat(read(write(body(true).put("routeFirst", false))).get("routeFirst").asBoolean()).isFalse();
    }
}
