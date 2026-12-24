package za.kaapspoor.server.visit;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

/**
 * Landmarks placed by jdbc, and visits and tracks made through the API, for the visit tests and their
 * neighbours. Positions are given as metres north and east of {@link #LON}, {@link #LAT}.
 */
public final class VisitFixtures {

    /** The origin every test line starts from: a point on the Back Table. */
    public static final double LON = 18.4;
    public static final double LAT = -33.97;
    /** Metres in a degree of latitude, and of longitude at {@link #LAT}, near enough for the offsets used here. */
    private static final double M_PER_DEG_LAT = 110_922;
    private static final double M_PER_DEG_LON = 92_416;

    private final MockMvc mvc;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;
    private final InMemoryMediaStore store;

    public VisitFixtures(MockMvc mvc, ObjectMapper json, JdbcTemplate jdbc, InMemoryMediaStore store) {
        this.mvc = mvc;
        this.json = json;
        this.jdbc = jdbc;
        this.store = store;
    }

    public static double lon(double eastM) {
        return LON + eastM / M_PER_DEG_LON;
    }

    public static double lat(double northM) {
        return LAT + northM / M_PER_DEG_LAT;
    }

    /** A landmark {@code eastM} metres east and {@code northM} metres north of the origin. */
    public String landmark(String id, String kind, double eastM, double northM) {
        jdbc.update("""
                insert into landmark (id, region, name, kind, location, updated_at)
                values (?, 'cape-town', ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, now())""",
                id, id, kind, lon(eastM), lat(northM));
        return id;
    }

    public void retire(String landmarkId) {
        jdbc.update("update landmark set retired_at = now() where id = ?", landmarkId);
    }

    public ObjectNode visitBody(String landmarkId, String visitedOn, Instant updatedAt) {
        ObjectNode n = json.createObjectNode();
        n.put("landmarkId", landmarkId);
        if (visitedOn == null) {
            n.putNull("visitedOn");
        } else {
            n.put("visitedOn", visitedOn);
        }
        n.put("description", "Windy at the top");
        n.put("visibility", "FRIENDS");
        n.put("updatedAt", updatedAt.toString());
        n.put("deleted", false);
        return n;
    }

    public ResultActions putVisit(String token, UUID id, ObjectNode body) throws Exception {
        return mvc.perform(put("/api/v1/visits/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    public JsonNode putVisitOk(String token, UUID id, ObjectNode body) throws Exception {
        String s = putVisit(token, id, body).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    /** A by-hand visit of the landmark, shared as given. */
    public UUID tick(String token, String landmarkId, String visibility, Instant at) throws Exception {
        UUID id = UUID.randomUUID();
        ObjectNode b = visitBody(landmarkId, null, at);
        b.put("visibility", visibility);
        putVisitOk(token, id, b);
        return id;
    }

    public JsonNode untick(String token, UUID id, String landmarkId, Instant at) throws Exception {
        ObjectNode b = visitBody(landmarkId, null, at);
        b.put("deleted", true);
        return putVisitOk(token, id, b);
    }

    public JsonNode feed(String token, String query) throws Exception {
        String s = mvc.perform(get("/api/v1/visits" + query).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(s);
    }

    /** A track body whose line runs through the given points, each [metres east, metres north] of the origin. */
    public ObjectNode trackBody(Instant updatedAt, double[]... pointsM) {
        ObjectNode n = json.createObjectNode();
        n.put("name", "Morning walk");
        n.put("source", "RECORDED");
        n.put("addedAt", updatedAt.toString());
        n.put("startedAt", updatedAt.minusSeconds(3600).toString());
        n.put("endedAt", updatedAt.toString());
        n.put("distanceM", 2000);
        n.put("ascentM", 100);
        n.put("movingS", 3000);
        n.putArray("bbox").add(18.3).add(-34.1).add(18.5).add(-33.9);
        ArrayNode seg = n.putArray("line").addArray();
        for (double[] p : pointsM) {
            seg.addArray().add(lon(p[0])).add(lat(p[1]));
        }
        n.put("updatedAt", updatedAt.toString());
        n.put("deleted", false);
        return n;
    }

    /** Plants the track's file and records it, with a line through the given points. */
    public void putTrack(String token, UUID userId, UUID id, Instant updatedAt, double[]... pointsM) throws Exception {
        putTrack(token, userId, id, trackBody(updatedAt, pointsM));
    }

    public void putTrack(String token, UUID userId, UUID id, ObjectNode body) throws Exception {
        store.put("tracks/" + userId + "/" + id + ".json.gz", 1000, Instant.now());
        mvc.perform(put("/api/v1/tracks/" + id)
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(body)))
                .andExpect(status().isOk());
    }

    /** A photo's write with a by-hand visit as its parent. It sends a pin, which the server must ignore. */
    public ObjectNode visitPhotoBody(UUID visitId, Instant updatedAt) {
        ObjectNode n = json.createObjectNode();
        n.putNull("hikeId");
        n.put("visitId", visitId.toString());
        n.put("description", "The hut door");
        n.put("takenAt", updatedAt.minusSeconds(3600).toString());
        n.putArray("pin").add(1.5).add(2.5);
        n.put("pinAlongM", 77.0);
        n.put("width", 1600);
        n.put("height", 1200);
        n.put("updatedAt", updatedAt.toString());
        n.put("deleted", false);
        return n;
    }

    public ResultActions putPhoto(String token, UUID id, ObjectNode body) throws Exception {
        return mvc.perform(put("/api/v1/photos/" + id)
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    /** Plants both files and records the photo on the visit. */
    public UUID visitPhoto(String token, UUID userId, UUID visitId, Instant at, long fullBytes, long thumbBytes)
            throws Exception {
        UUID id = UUID.randomUUID();
        plant(userId, id, fullBytes, thumbBytes);
        putPhoto(token, id, visitPhotoBody(visitId, at)).andExpect(status().isOk());
        return id;
    }

    public void plant(UUID userId, UUID photoId, long fullBytes, long thumbBytes) {
        store.put("photos/" + userId + "/" + photoId + "/full", fullBytes, Instant.now());
        store.put("photos/" + userId + "/" + photoId + "/thumb", thumbBytes, Instant.now());
    }

    /** Asks for a visit photo's two signed PUTs. */
    public ResultActions uploadForVisit(String token, UUID id, UUID visitId, long fullBytes, long thumbBytes)
            throws Exception {
        ObjectNode b = json.createObjectNode();
        b.put("visitId", visitId.toString());
        b.put("fullBytes", fullBytes);
        b.put("thumbBytes", thumbBytes);
        return mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .post("/api/v1/photos/" + id + "/upload")
                .header("Authorization", "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(b)));
    }

    /** The landmark ids a hike has ticked and not lost, in order. */
    public java.util.List<String> tickedBy(UUID hikeId) {
        return jdbc.queryForList(
                "select landmark_id from visit where hike_id = ? and deleted_at is null order by landmark_id",
                String.class, hikeId);
    }

    public UUID visitOf(UUID hikeId, String landmarkId) {
        return jdbc.queryForObject("select id from visit where hike_id = ? and landmark_id = ?", UUID.class,
                hikeId, landmarkId);
    }

    public long revisionOf(UUID visitId) {
        return jdbc.queryForObject("select revision from visit where id = ?", Long.class, visitId);
    }
}
