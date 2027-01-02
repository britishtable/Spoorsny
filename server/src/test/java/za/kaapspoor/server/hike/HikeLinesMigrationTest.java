package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;
import static za.kaapspoor.server.hike.ShareFixtures.run;
import static za.kaapspoor.server.hike.ShareFixtures.wkt;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Stream;
import org.assertj.core.api.SoftAssertions;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.containers.PostgreSQLContainer;
import za.kaapspoor.server.TestcontainersConfig;

/**
 * V34, which moves hikes and tracks to hikes that own their lines, on a database that stands at V33 with people's
 * hikes and tracks in it; and V35 after it, on what V34 leaves.
 */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class HikeLinesMigrationTest {

    /** A walk of 3 km, and a file of another place. */
    private static final String WALK = wkt(run(0, 0, 3000, 0, 50));
    private static final String ELSEWHERE = wkt(run(0, 20_000, 3000, 20_000, 50));

    @Autowired PostgreSQLContainer<?> postgres;
    @Autowired JdbcTemplate main;
    @Autowired ObjectMapper json;

    DriverManagerDataSource source;
    JdbcTemplate jdbc;

    @BeforeEach
    void aDatabaseAtV33() {
        if (main.queryForObject("select count(*) from pg_database where datname = 'at_v33'", Integer.class) == 0) {
            main.execute("create database at_v33");
            Flyway.configure().dataSource(database("at_v33")).target("33").load().migrate();
        }
        main.execute("drop database if exists moving");
        main.execute("create database moving template at_v33");
        source = database("moving");
        jdbc = new JdbcTemplate(source);
    }

    @AfterEach
    void drop() {
        main.execute("drop database moving");
    }

    private DriverManagerDataSource database(String name) {
        return DataSourceBuilder.create().url(postgres.getJdbcUrl().replace("/" + postgres.getDatabaseName(), "/" + name))
                .username(postgres.getUsername()).password(postgres.getPassword()).type(DriverManagerDataSource.class).build();
    }

    /** As the server will run it: by Flyway, each in one transaction. V35 goes with V34 in one release, so every case here is one that V35 meets. */
    private void migrate() {
        Flyway.configure().dataSource(source).target("35").load().migrate();
    }

    // ---- what is there before ----

    private UUID person() {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at, hike_revision) values (?, ?, 'M', now(), 40)", id, id + "@example.com");
        return id;
    }

    /** A hike of 1 December 2026, last written at noon. */
    private UUID hike(UUID owner, UUID trackId, String summary) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, title, hiked_on, track_id, summary, client_updated_at, revision,"
                + " received_at) values (?, ?, 'FRIENDS', 'PRIVATE', 'A walk', '2026-12-01', ?, ?::jsonb, '2026-12-01T12:00:00Z', 7, now())",
                id, owner, trackId, summary);
        return id;
    }

    /** A recording from 08:00 to 10:00 (UTC) that day, of 924 m, 20 m up and 7,200 s moving. */
    private UUID track(UUID owner, String source, String line, Integer mark) {
        return track(owner, source, line, mark, "2026-12-01T08:00:00Z", "2026-12-01T10:00:00Z");
    }

    private UUID track(UUID owner, String source, String line, Integer mark, String from, String to) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into track (id, user_id, name, source, added_at, started_at, ended_at, distance_m, ascent_m, moving_s, bbox, line,"
                + " file_bytes, terrain, client_updated_at, revision, received_at) values (?, ?, 'A track', ?, now(), ?::timestamptz, ?::timestamptz,"
                + " 924, 20, 7200, '{18.4,-34,18.41,-33.9}', ST_GeogFromText(?), 1234, ?, now(), 1, now())", id, owner, source, from, to, line, mark);
        return id;
    }

    private static String summary(Integer mark) {
        return "{\"version\":1,\"pace\":1.1,\"actual\":{\"distanceM\":5000,\"ascentM\":300,\"movingS\":6000,\"elapsedS\":9000,\"stoppedS\":3000"
                + (mark == null ? "" : ",\"terrain\":" + mark) + "}}";
    }

    private void picture(UUID owner, UUID hike) {
        jdbc.update("insert into hike_map_picture (hike_id, user_id, file_id, stamp, content_type, width, height, bytes, received_at)"
                + " values (?, ?, gen_random_uuid(), 's', 'image/webp', 10, 10, 10, now())", hike, owner);
    }

    // ---- the cases the phone's move is run on too ----

    /** An id for each name in a case, in the names' own order: the rule settles ties by id. */
    private static Map<String, UUID> idsOf(JsonNode c, int number) {
        TreeSet<String> names = new TreeSet<>();
        c.get("hikes").forEach(h -> Stream.of("id", "trackId").map(h::get).filter(n -> !n.isNull()).forEach(n -> names.add(n.asText())));
        c.get("tracks").forEach(t -> names.add(t.get("id").asText()));
        c.get("tombstones").forEach(t -> names.add(t.asText()));
        Map<String, UUID> ids = new HashMap<>();
        for (String name : names) {
            ids.put(name, UUID.fromString(String.format("%08x-0000-4000-8000-%012x", number, ids.size())));
        }
        return ids;
    }

    private static String text(JsonNode of, String field) {
        return of.get(field).isNull() ? null : of.get(field).asText();
    }

    private UUID seed(JsonNode c, Map<String, UUID> ids) {
        UUID owner = person();
        for (JsonNode h : c.get("hikes")) {
            jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, title, hiked_on, started_at, finished_at, track_id, summary,"
                    + " client_updated_at, deleted_at, revision, received_at) values (?, ?, 'PRIVATE', 'PRIVATE', ?, ?::date, ?::timestamptz,"
                    + " ?::timestamptz, ?, ?::jsonb, ?::timestamptz, case when ? then now() end, 7, now())",
                    ids.get(text(h, "id")), owner, text(h, "title"), text(h, "date"), text(h, "startedAt"), text(h, "finishedAt"),
                    ids.get(text(h, "trackId")), h.get("summary").isNull() ? null : h.get("summary").toString(), text(h, "updatedAt"),
                    h.get("deleted").asBoolean());
        }
        for (JsonNode id : c.get("tombstones")) {
            jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, client_updated_at, deleted_at, revision, received_at)"
                    + " values (?, ?, 'PRIVATE', 'PRIVATE', now(), now(), 7, now())", ids.get(id.asText()), owner);
        }
        for (JsonNode t : c.get("tracks")) {
            jdbc.update("insert into track (id, user_id, name, source, added_at, started_at, ended_at, distance_m, ascent_m, moving_s, line,"
                    + " file_bytes, terrain, client_updated_at, deleted_at, revision, received_at) values (?, ?, ?, ?, ?::timestamptz,"
                    + " ?::timestamptz, ?::timestamptz, ?, ?, ?, ST_GeogFromText(?), 10, ?, now(), case when ? then now() end, 1, now())",
                    ids.get(text(t, "id")), owner, text(t, "name"), text(t, "source"), text(t, "addedAt"), text(t, "startedAt"),
                    text(t, "endedAt"), t.get("distanceM").asDouble(), t.get("ascentM").asInt(), t.get("movingS").asInt(),
                    t.get("hasLine").asBoolean() ? "MULTILINESTRING((18.4 -34, 18.41 -34))" : null,
                    t.get("terrain").isNull() ? null : t.get("terrain").asInt(), t.get("deleted").asBoolean());
        }
        return owner;
    }

    @Test
    void everyCaseMovesAsThePhoneMovesIt() throws Exception {
        JsonNode cases = json.readTree(new ClassPathResource("moving-rule/cases.json").getInputStream());
        assertThat(cases).hasSizeGreaterThan(20);
        List<Map<String, UUID>> ids = new ArrayList<>();
        List<UUID> owners = new ArrayList<>();
        for (JsonNode c : cases) {
            ids.add(idsOf(c, ids.size()));
            owners.add(seed(c, ids.get(ids.size() - 1)));
        }
        migrate();

        SoftAssertions all = new SoftAssertions();
        for (int i = 0; i < cases.size(); i++) {
            JsonNode c = cases.get(i);
            Map<String, UUID> id = ids.get(i);
            List<String> live = new ArrayList<>();
            List<UUID> gone = new ArrayList<>();
            c.get("tombstones").forEach(t -> gone.add(id.get(t.asText())));
            for (JsonNode h : c.get("moved").get("hikes")) {
                UUID hike = id.get(text(h, "id"));
                if (h.get("deleted").asBoolean()) {
                    gone.add(hike);
                } else {
                    live.add(hike + " " + id.get(text(h, "fileId")) + " " + text(h, "date") + " " + text(h, "title"));
                }
            }
            List<String> routes = new ArrayList<>();
            c.get("moved").get("routes").forEach(r -> routes.add(id.get(text(r, "id")) + " " + text(r, "name")));
            String name = c.get("name").asText();
            UUID owner = owners.get(i);
            all.assertThat(jdbc.query("select id, file_id, hiked_on, title from hike where user_id = ? and deleted_at is null",
                    (rs, n) -> rs.getString(1) + " " + rs.getString(2) + " " + rs.getString(3) + " " + rs.getString(4), owner))
                    .as(name).containsExactlyInAnyOrderElementsOf(live);
            all.assertThat(jdbc.queryForList("select id from hike where user_id = ? and deleted_at is not null", UUID.class, owner))
                    .as(name + ": deleted").containsExactlyInAnyOrderElementsOf(gone);
            all.assertThat(jdbc.queryForList("select id || ' ' || name from own_route where user_id = ? and deleted_at is null", String.class, owner))
                    .as(name + ": routes").containsExactlyInAnyOrderElementsOf(routes);
        }
        all.assertAll();
    }

    @Test
    void aRecordingThatCannotBeReadAsAWalkIsARouteToFollow() {
        UUID owner = person();
        UUID noTimes = track(owner, "RECORDED", WALK, null, null, null);
        UUID noEnd = track(owner, "RECORDED", WALK, null, "2026-12-01T08:00:00Z", null);
        // What the app sends of one with under two points.
        UUID noLine = track(owner, "RECORDED", null, null);
        migrate();
        assertThat(jdbc.queryForList("select id from own_route where source = 'RECORDED'", UUID.class)).containsExactlyInAnyOrder(noTimes, noEnd, noLine);
        assertThat(jdbc.queryForObject("select count(*) from hike", Integer.class)).isZero();
    }

    @Test
    void anotherPersonsHikeNeverTakesALine() {
        UUID owner = person();
        UUID other = person();
        UUID recording = track(owner, "RECORDED", WALK, null);
        UUID theirs = hike(other, recording, null);
        // Not expected of ids made at random, and the move must not stop at it.
        UUID sameId = track(owner, "RECORDED", WALK, null);
        jdbc.update("update hike set id = ? where id = ?", sameId, hike(other, null, null));
        migrate();
        assertThat(jdbc.queryForObject("select file_id from hike where id = ?", UUID.class, theirs)).isNull();
        assertThat(jdbc.queryForList("select id from hike where user_id = ?", UUID.class, owner)).containsExactly(recording);
        assertThat(jdbc.queryForList("select id from own_route where user_id = ?", UUID.class, owner)).containsExactly(sameId);
    }

    /** V35 on hikes that have lines and times by then: it only adds, every hike is the whole of its recording, and its checks hold on them. */
    @Test
    void everyMovedHikeIsTheWholeOfItsRecording() {
        UUID owner = person();
        UUID withLine = hike(owner, track(owner, "RECORDED", WALK, null), null);
        UUID made = track(owner, "RECORDED", ELSEWHERE, null);
        UUID byHand = hike(owner, null, null);
        migrate();
        assertThat(jdbc.queryForObject("select version from flyway_schema_history order by installed_rank desc limit 1", String.class)).isEqualTo("35");
        assertThat(jdbc.queryForList("select id from hike where user_id = ? and file_id is not null", UUID.class, owner)).containsExactlyInAnyOrder(withLine, made);
        assertThat(jdbc.queryForObject("select count(*) from hike where num_nonnulls(part_from, part_to, part_moved_at) > 0", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from hike where user_id = ?", Integer.class, owner)).isEqualTo(3);
        assertThat(jdbc.queryForObject("select line_started_at = '2026-12-01T08:00:00Z' and line_ended_at = '2026-12-01T10:00:00Z' from hike where id = ?",
                Boolean.class, withLine)).isTrue();

        // A part inside the line's times is taken on such a row, and one that the line runs out of is not.
        String part = "update hike set part_from = ?::timestamptz, part_to = ?::timestamptz, part_moved_at = now() where id = ?";
        jdbc.update(part, null, "2026-12-01T10:00:00Z", withLine);
        jdbc.update(part, null, null, byHand);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(part, null, "2026-12-01T09:00:00Z", withLine))
                .hasMessageContaining("hike_line_in_part");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update("update hike set part_to = now(), part_moved_at = null where id = ?", made))
                .hasMessageContaining("hike_part_whole");
    }

    @Test
    void aHikeTakesAllThatItsTrackHad() {
        UUID owner = person();
        UUID imported = track(owner, "IMPORTED", WALK, null);
        UUID hike = hike(owner, imported, null);
        migrate();
        Map<String, Object> row = jdbc.queryForMap("select file_id, line_source, file_bytes, line_bbox::text as bbox, ST_AsText(line) as line,"
                + " line_started_at = '2026-12-01T08:00:00Z' and line_ended_at = '2026-12-01T10:00:00Z' as times,"
                + " client_updated_at = '2026-12-01T12:00:00Z' as as_written, visibility from hike where id = ?", hike);
        assertThat(row).containsEntry("file_id", imported).containsEntry("line_source", "IMPORTED").containsEntry("file_bytes", 1234L)
                .containsEntry("bbox", "{18.4,-34,18.41,-33.9}").containsEntry("times", true).containsEntry("as_written", true)
                .containsEntry("visibility", "FRIENDS");
        assertThat((String) row.get("line")).isEqualTo(jdbc.queryForObject("select ST_AsText(ST_GeogFromText(?))", String.class, WALK));
    }

    @Test
    void aMovedLineKeepsItsHideZones() {
        UUID owner = person();
        UUID owned = track(owner, "RECORDED", WALK, null);
        UUID hike = hike(owner, owned, null);
        UUID free = track(owner, "RECORDED", ELSEWHERE, null);
        String zonesOf = "select start_zone_id, end_zone_id from %s where id = ?";
        Map<String, Object> ownedZones = jdbc.queryForMap(zonesOf.formatted("track"), owned);
        Map<String, Object> freeZones = jdbc.queryForMap(zonesOf.formatted("track"), free);
        assertThat(ownedZones.values()).doesNotContainNull().doesNotContainAnyElementsOf(freeZones.values());
        String every = "select id, ST_AsText(centre) as centre, ST_AsText(anchor) as anchor, radius_m from hide_zone order by id";
        List<Map<String, Object>> before = jdbc.queryForList(every);
        migrate();
        assertThat(jdbc.queryForMap(zonesOf.formatted("hike"), hike)).isEqualTo(ownedZones);
        assertThat(jdbc.queryForMap(zonesOf.formatted("hike"), free)).isEqualTo(freeZones);
        assertThat(jdbc.queryForList(every)).hasSize(4).isEqualTo(before);
    }

    @Test
    void aZoneOnlyRoutesUsedForgetsItsAnchor() {
        UUID owner = person();
        UUID hike = hike(owner, track(owner, "RECORDED", WALK, null), null);
        // From where the walk starts, to somewhere else.
        track(owner, "IMPORTED", wkt(run(0, 0, 0, 9000, 50)), null);
        assertThat(jdbc.queryForObject("select count(*) from hide_zone where anchor is not null", Integer.class)).isEqualTo(3);
        migrate();
        assertThat(jdbc.queryForObject("select count(*) from hide_zone", Integer.class)).isEqualTo(3);
        assertThat(jdbc.queryForObject("select array_agg(id order by id) = (select array[least(start_zone_id, end_zone_id),"
                + " greatest(start_zone_id, end_zone_id)] from hike where id = ?) from hide_zone where anchor is not null", Boolean.class, hike)).isTrue();
    }

    @Test
    void everyHikeItChangesHasANewRevision() {
        UUID owner = person();
        UUID withLine = hike(owner, track(owner, "RECORDED", WALK, null), null);
        UUID narrowed = hike(owner, null, summary(null));
        // Its phone is to hear that it has no line.
        UUID lost = hike(owner, UUID.randomUUID(), null);
        UUID made = track(owner, "RECORDED", WALK, null);
        UUID untouched = hike(owner, null, null);
        UUID other = person();
        UUID theirs = hike(other, null, null);
        migrate();
        List<Long> changed = Stream.of(withLine, narrowed, lost, made).map(this::revision).toList();
        assertThat(changed).containsExactlyInAnyOrder(41L, 42L, 43L, 44L);
        assertThat(revision(untouched)).isEqualTo(7);
        assertThat(revision(theirs)).isEqualTo(7);
        assertThat(jdbc.queryForObject("select hike_revision from app_user where id = ?", Long.class, owner)).isEqualTo(44);
        assertThat(jdbc.queryForObject("select hike_revision from app_user where id = ?", Long.class, other)).isEqualTo(40);
    }

    private long revision(UUID hike) {
        return jdbc.queryForObject("select revision from hike where id = ?", Long.class, hike);
    }

    /** A hike as the app makes one for a recording: under the recording's id. */
    private void made(UUID owner, UUID recording) {
        jdbc.update("update hike set id = ?, visibility = 'PRIVATE', plan = '{}', route_first = true,"
                + " started_at = now(), finished_at = now() where id = ?", recording, hike(owner, recording, summary(203)));
    }

    @Test
    void aHiddenTwinIsDeletedWithANewRevision() {
        UUID owner = person();
        UUID live = track(owner, "RECORDED", WALK, null);
        UUID gone = track(owner, "RECORDED", null, null, null, null);
        jdbc.update("update track set deleted_at = now() where id = ?", gone);
        UUID missing = UUID.randomUUID();
        List<UUID> twins = List.of(live, gone, missing);
        List<UUID> own = new ArrayList<>();
        for (UUID recording : twins) {
            made(owner, recording);
            own.add(hike(owner, recording, null));
        }
        // Not a twin: the other hike on its recording is deleted, or is another person's.
        UUID alone = track(owner, "RECORDED", WALK, null);
        made(owner, alone);
        jdbc.update("update hike set deleted_at = now() where id = ?", hike(owner, alone, null));
        hike(person(), alone, null);
        // The places it ticked go with it, each told of; the other hike's stay.
        jdbc.update("insert into landmark (id, region, name, kind, location, updated_at) values ('r/a', 'r', 'A', 'peak', 'POINT(18.4 -34)', now()),"
                + " ('r/b', 'r', 'B', 'peak', 'POINT(18.4 -34)', now())");
        jdbc.update("update app_user set visit_revision = 10 where id = ?", owner);
        String visit = "insert into visit (id, user_id, landmark_id, hike_id, client_updated_at, revision, received_at)"
                + " values (gen_random_uuid(), ?, ?, ?, now(), 5, now())";
        jdbc.update(visit, owner, "r/a", live);
        jdbc.update(visit, owner, "r/b", live);
        jdbc.update(visit, owner, "r/a", own.get(0));
        migrate();

        for (UUID twin : twins) {
            assertThat(jdbc.queryForObject("select deleted_at is not null and title = '' and description = '' and notes = '' and not route_first"
                    + " and num_nonnulls(hiked_on, started_at, finished_at, plan, summary, review_note, review_enjoyment, line, file_id, distance_m,"
                    + " figures_mark) = 0 and client_updated_at = '2026-12-01T12:00:00Z' from hike where id = ?", Boolean.class, twin)).isTrue();
            assertThat(revision(twin)).isGreaterThan(40);
        }
        assertThat(jdbc.queryForObject("select count(*) from hike where user_id = ? and deleted_at is null", Integer.class, owner)).isEqualTo(4);
        assertThat(jdbc.queryForObject("select file_id from hike where id = ?", UUID.class, own.get(0))).isEqualTo(live);
        assertThat(jdbc.queryForMap("select file_id, title, deleted_at from hike where id = ?", alone))
                .containsEntry("file_id", alone).containsEntry("title", "A walk").containsEntry("deleted_at", null);
        assertThat(jdbc.queryForObject("select hike_revision from app_user where id = ?", Long.class, owner))
                .isEqualTo(jdbc.queryForObject("select max(revision) from hike where user_id = ?", Long.class, owner));
        assertThat(jdbc.queryForList("select revision from visit where hike_id = ? and deleted_at is not null order by revision", Long.class, live))
                .containsExactly(11L, 12L);
        assertThat(jdbc.queryForObject("select revision from visit where hike_id = ? and deleted_at is null", Long.class, own.get(0))).isEqualTo(5);
        assertThat(jdbc.queryForObject("select visit_revision from app_user where id = ?", Long.class, owner)).isEqualTo(12);
    }

    @Test
    void aTwinWithWordsOrAPhotoIsKept() {
        UUID owner = person();
        String photo = "insert into photo (id, user_id, hike_id, width, height, full_bytes, thumb_bytes, client_updated_at, deleted_at, revision,"
                + " received_at) select gen_random_uuid(), user_id, id, 1, 1, 1, 1, now(), %s, 1, now() from hike where id = ?";
        String said = "insert into %s select gen_random_uuid(), user_id, 'HIKE', id, user_id, 'WELL_DONE', now() from hike where id = ?";
        Map<String, String> used = Map.of(
                "notes", "update hike set notes = 'n' where id = ?",
                "description", "update hike set description = 'd' where id = ?",
                "review", "update hike set review_note = 'w' where id = ?",
                "friends", "update hike set visibility = 'FRIENDS' where id = ?",
                "photo", photo.formatted("null"),
                "reaction", said.formatted("reaction (id, user_id, target_type, target_id, target_user_id, kind, created_at)"),
                "comment", said.formatted("comment (id, user_id, target_type, target_id, target_user_id, body, created_at)"));
        Map<String, UUID> twins = new HashMap<>();
        used.forEach((what, sql) -> {
            twins.put(what, twin(owner));
            jdbc.update(sql, twins.get(what));
        });
        UUID photoGone = twin(owner);
        jdbc.update(photo.formatted("now()"), photoGone);
        migrate();
        twins.forEach((what, id) -> {
            assertThat(jdbc.queryForObject("select deleted_at is null and title = 'A walk' and file_id is null and line is null and distance_m = 5000"
                    + " and figures_mark is null from hike where id = ?", Boolean.class, id)).as(what).isTrue();
            assertThat(revision(id)).as(what).isGreaterThan(40);
        });
        assertThat(jdbc.queryForObject("select deleted_at is not null from hike where id = ?", Boolean.class, photoGone)).isTrue();
    }

    /** A hike made for a recording that the hiker's own hike has too. */
    private UUID twin(UUID owner) {
        UUID recording = track(owner, "RECORDED", WALK, null);
        made(owner, recording);
        hike(owner, recording, null);
        return recording;
    }

    @Test
    void theFiguresAreTheSummarysOrTheTracksByTheMark() {
        UUID owner = person();
        record Seen(String of, UUID hike, String figures) {}
        List<Seen> expected = new ArrayList<>();
        Integer[][] marks = {{203, 103}, {203, 203}, {203, null}, {null, null}, {103, 203}, {null, 203}, {null, 0}};
        for (Integer[] m : marks) {
            boolean summarys = m[1] == null || m[0] != null && m[0] >= m[1];
            expected.add(new Seen(m[0] + " and " + m[1], hike(owner, track(owner, "RECORDED", WALK, m[1]), summary(m[0])),
                    summarys ? "5000 300 6000 " + m[0] : "924 20 7200 " + m[1]));
        }
        expected.add(new Seen("no summary", hike(owner, track(owner, "RECORDED", WALK, 3), null), "924 20 7200 3"));
        expected.add(new Seen("a summary with no figures", hike(owner, track(owner, "RECORDED", WALK, 3),
                "{\"actual\":{\"distanceM\":null,\"ascentM\":null,\"movingS\":null,\"elapsedS\":9,\"stoppedS\":null,\"terrain\":203}}"), "924 20 7200 3"));
        // A figure the winning set lacks is the track's: a climb or time that was known is not lost.
        String part = "{\"actual\":{\"distanceM\":5000,\"ascentM\":%s,\"movingS\":%s,\"terrain\":%d}}";
        expected.add(new Seen("no climb", hike(owner, track(owner, "RECORDED", WALK, 103), part.formatted("null", "6000", 203)), "5000 20 6000 203"));
        expected.add(new Seen("no moving time", hike(owner, track(owner, "RECORDED", WALK, null), part.formatted("300", "null", 203)), "5000 300 7200 203"));
        expected.add(new Seen("a distance alone", hike(owner, track(owner, "RECORDED", WALK, 203), part.formatted("null", "-5", 203)), "5000 20 7200 203"));
        expected.add(new Seen("a lesser distance alone", hike(owner, track(owner, "RECORDED", WALK, 103), part.formatted("null", "null", 3)), "924 20 7200 103"));
        expected.add(new Seen("no climb and no line", hike(owner, null, part.formatted("null", "6000", 203)), "5000 null 6000 null"));
        expected.add(new Seen("no line", hike(owner, null, summary(203)), "5000 300 6000 null"));
        expected.add(new Seen("nothing", hike(owner, null, null), "null null null null"));
        // The server never looked inside a summary: whatever an app put there, the move goes on.
        expected.add(new Seen("nonsense", hike(owner, null, "{\"actual\":{\"distanceM\":1e300,\"ascentM\":\"high\",\"movingS\":-5}}"), "null null null null"));
        expected.add(new Seen("no actual", hike(owner, null, "{\"actual\":7}"), "null null null null"));
        UUID made = track(owner, "RECORDED", WALK, 103);
        expected.add(new Seen("made", made, "924 20 7200 103"));
        migrate();
        for (Seen s : expected) {
            assertThat(jdbc.queryForObject("select concat_ws(' ', coalesce(distance_m::text, 'null'), coalesce(ascent_m::text, 'null'),"
                    + " coalesce(moving_s::text, 'null'), coalesce(figures_mark::text, 'null')) from hike where id = ?", String.class, s.hike()))
                    .as(s.of()).isEqualTo(s.figures());
        }
    }

    @Test
    void summaryActualKeepsOnlyTheTimes() throws Exception {
        UUID owner = person();
        UUID hike = hike(owner, null, summary(203));
        UUID odd = hike(owner, null, "{\"actual\":7}");
        migrate();
        String of = "select summary::text from hike where id = ?";
        assertThat(json.readTree(jdbc.queryForObject(of, String.class, hike)))
                .isEqualTo(json.readTree("{\"version\":1,\"pace\":1.1,\"actual\":{\"elapsedS\":9000,\"stoppedS\":3000}}"));
        assertThat(json.readTree(jdbc.queryForObject(of, String.class, odd))).isEqualTo(json.readTree("{\"actual\":7}"));
    }

    @Test
    void aMadeHikeIsPrivateAndDatedInSouthAfrica() {
        UUID owner = person();
        UUID recording = track(owner, "RECORDED", WALK, null, "2026-12-01T22:30:00Z", "2026-12-02T01:00:00.123456Z");
        jdbc.update("update track set name = 'Track 2 Dec 2026' where id = ?", recording);
        UUID named = track(owner, "RECORDED", WALK, null);
        jdbc.update("update track set name = 'Track 2 Dec 2026 with Sam' where id = ?", named);
        // A phone whose clock was wrong: no edit of the hiker's could ever be later.
        UUID ahead = track(owner, "RECORDED", WALK, null, "2096-12-01T08:00:00Z", "2096-12-01T09:00:00Z");
        migrate();
        assertThat(jdbc.queryForMap("select hiked_on::text as day, visibility, notes_visibility, title, hide_ends, share_confirmed,"
                + " started_at = '2026-12-01T22:30:00Z' and finished_at = '2026-12-02T01:00:00.123456Z' as times,"
                + " client_updated_at = '2026-12-02T01:00:00.123Z' as dated_by_its_end from hike where id = ?", recording))
                .isEqualTo(Map.of("day", "2026-12-02", "visibility", "PRIVATE", "notes_visibility", "PRIVATE", "title", "Hike 2 Dec 2026",
                        "hide_ends", false, "share_confirmed", true, "times", true, "dated_by_its_end", true));
        assertThat(jdbc.queryForObject("select title from hike where id = ?", String.class, named)).isEqualTo("Track 2 Dec 2026 with Sam");
        assertThat(jdbc.queryForObject("select client_updated_at <= now() from hike where id = ?", Boolean.class, ahead)).isTrue();
    }

    @Test
    void storedMapPicturesAreStale() {
        UUID owner = person();
        picture(owner, hike(owner, track(owner, "RECORDED", WALK, null), null));
        picture(owner, hike(owner, null, null));
        migrate();
        assertThat(jdbc.queryForList("select stale from hike_map_picture", Boolean.class)).containsExactly(true, true);
    }

    @Test
    void whateverChangesTheLineOthersGetStillMakesItsPictureStale() {
        UUID owner = person();
        UUID hike = hike(owner, track(owner, "RECORDED", WALK, null), null);
        picture(owner, hike);
        migrate();
        for (String change : List.of("update hike set hide_ends = not hide_ends", "update hike set line = ST_GeogFromText('" + ELSEWHERE + "')",
                "update hide_zone set radius_m = 800", "update hike set deleted_at = now()", "update hike set start_zone_id = null")) {
            jdbc.update("update hike_map_picture set stale = false");
            // The same line written again, or a new title, changes nothing.
            jdbc.update("update hike set line = line, title = title || '.'");
            assertThat(jdbc.queryForObject("select stale from hike_map_picture", Boolean.class)).as("before: " + change).isFalse();
            jdbc.update(change);
            assertThat(jdbc.queryForObject("select stale from hike_map_picture", Boolean.class)).as(change).isTrue();
        }
    }

    @Test
    void noColumnOrTriggerStillNamesTrackId() {
        migrate();
        assertThat(jdbc.queryForList("select table_name || '.' || column_name from information_schema.columns where table_schema = 'public'"
                + " and (column_name = 'track_id' or table_name = 'track')", String.class)).isEmpty();
        assertThat(jdbc.queryForList("select tgname from pg_trigger where pg_get_triggerdef(oid) ~ '\\mtrack(_id|_hide_zones)?\\M'", String.class)).isEmpty();
        assertThat(jdbc.queryForList("select proname from pg_proc where pronamespace = 'public'::regnamespace"
                + " and (prosrc ~ '\\mtrack(_id)?\\M' or proname ~ 'track')"
                // PostGIS brings functions of its own.
                + " and not exists (select 1 from pg_depend d where d.objid = pg_proc.oid and d.deptype = 'e')", String.class)).isEmpty();
        assertThat(jdbc.queryForList("select indexname from pg_indexes where schemaname = 'public' and indexname like 'track%'", String.class)).isEmpty();
        assertThat(jdbc.queryForList("select column_name from information_schema.columns where table_name = 'own_route'", String.class))
                .containsExactlyInAnyOrder("id", "user_id", "name", "source", "added_at", "distance_m", "ascent_m", "bbox", "line", "file_bytes",
                        "client_updated_at", "deleted_at", "revision", "received_at", "terrain");
    }

    @Test
    void aLineWrittenAfterwardsGetsZonesFromTheHikeTrigger() {
        UUID owner = person();
        UUID hike = hike(owner, null, null);
        UUID later = hike(owner, null, null);
        migrate();
        String write = "update hike set line = ST_GeogFromText(?) where id = ?";
        String zoned = "select start_zone_id is not null and end_zone_id is not null from hike where id = ?";
        jdbc.update(write, WALK, hike);
        assertThat(jdbc.queryForObject(zoned, Boolean.class, hike)).isTrue();
        // Another from the same places has the same zones, and they keep their anchors for as long as one hike uses them.
        jdbc.update(write, WALK, later);
        assertThat(jdbc.queryForObject("select count(*) from hide_zone", Integer.class)).isEqualTo(2);
        jdbc.update(write, null, later);
        assertThat(jdbc.queryForObject("select count(*) from hide_zone where anchor is not null", Integer.class)).isEqualTo(2);
        jdbc.update(write, null, hike);
        assertThat(jdbc.queryForObject("select count(*) from hide_zone where anchor is null", Integer.class)).isEqualTo(2);

        jdbc.execute("create or replace function hide_zone_for(person uuid, place geography, keep bigint) returns bigint language plpgsql"
                + " volatile as $$ begin raise exception 'no zones today'; end $$");
        jdbc.update(write, WALK, hike);
        assertThat(jdbc.queryForMap("select line is not null as line, start_zone_id, end_zone_id from hike where id = ?", hike))
                .containsEntry("line", true).containsEntry("start_zone_id", null).containsEntry("end_zone_id", null);
    }
}
