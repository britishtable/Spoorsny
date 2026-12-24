package za.kaapspoor.server.visit;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Ticks the landmarks a finished hike's track passes: within {@link #NEAR_M} of its stored line, or
 * {@link #NEAR_PEAK_M} for peaks and viewpoints. Worked out again whenever the hike or its track is written,
 * so the ticks follow the line, without bringing back one its owner unticked.
 */
@Component
public class VisitTicker {

    static final int NEAR_M = 50;
    static final int NEAR_PEAK_M = 100;

    /**
     * The landmarks the hike passes, each with whether it is retired. Empty unless the hike is finished
     * and not deleted and its track is live, has a line and is the hike's owner's: hike.track_id has no
     * foreign key, so a hike can name anyone's track id, and that must tick nothing.
     */
    private static final String PASSED = """
            select l.id, l.retired_at is not null
            from hike h
            join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null and t.line is not null
            join landmark l on l.kind <> 'trailhead'
                and ST_DWithin(l.location, t.line, case when l.kind in ('peak', 'viewpoint') then %d else %d end)
            where h.id = ? and h.user_id = ? and h.finished_at is not null and h.deleted_at is null
            """.formatted(NEAR_PEAK_M, NEAR_M);

    private final JdbcTemplate jdbc;
    private final Clock clock;

    VisitTicker(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    private record Existing(UUID id, boolean live, boolean unticked) {}

    /**
     * Brings the hike's visits in line with what its track passes now. Called inside the hike's or the
     * track's own write, which holds the user-row lock: every row added or changed gets its own new
     * revision, and rows left alone keep theirs.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void retick(UUID userId, UUID hikeId) {
        Map<String, Boolean> passed = new HashMap<>();
        jdbc.query(PASSED, rs -> {
            passed.put(rs.getString(1), rs.getBoolean(2));
        }, hikeId, userId);
        Map<String, Existing> existing = new HashMap<>();
        jdbc.query("select landmark_id, id, deleted_at is null, unticked from visit where hike_id = ? and user_id = ?",
                rs -> {
                    existing.put(rs.getString(1),
                            new Existing(rs.getObject(2, UUID.class), rs.getBoolean(3), rs.getBoolean(4)));
                }, hikeId, userId);

        List<String> add = new ArrayList<>();
        List<UUID> revive = new ArrayList<>();
        List<UUID> remove = new ArrayList<>();
        for (Map.Entry<String, Boolean> p : passed.entrySet()) {
            Existing e = existing.get(p.getKey());
            boolean retired = p.getValue();
            if (e == null) {
                // A retired landmark keeps the visits it has and gains none.
                if (!retired) {
                    add.add(p.getKey());
                }
            } else if (!e.live() && !e.unticked() && !retired) {
                revive.add(e.id());
            }
        }
        for (Map.Entry<String, Existing> e : existing.entrySet()) {
            if (e.getValue().live() && !passed.containsKey(e.getKey())) {
                remove.add(e.getValue().id());
            }
        }
        int changes = add.size() + revive.size() + remove.size();
        if (changes == 0) {
            return;
        }
        // Sorted, so the same hike always numbers its visits the same way.
        add.sort(null);
        Timestamp now = Timestamp.from(clock.instant().truncatedTo(ChronoUnit.MICROS));
        long first = jdbc.queryForObject(
                "update app_user set visit_revision = visit_revision + ? where id = ? returning visit_revision",
                Long.class, changes, userId) - changes + 1;
        long[] revision = {first};

        jdbc.batchUpdate("insert into visit (id, user_id, landmark_id, hike_id, client_updated_at, revision, received_at)"
                + " values (?, ?, ?, ?, ?, ?, ?)", add, Math.max(1, add.size()), (ps, landmarkId) -> {
                    ps.setObject(1, UUID.randomUUID());
                    ps.setObject(2, userId);
                    ps.setString(3, landmarkId);
                    ps.setObject(4, hikeId);
                    ps.setTimestamp(5, now);
                    ps.setLong(6, revision[0]++);
                    ps.setTimestamp(7, now);
                });
        jdbc.batchUpdate("update visit set deleted_at = null, client_updated_at = ?, revision = ?, received_at = ?"
                + " where id = ?", revive, Math.max(1, revive.size()), (ps, id) -> {
                    ps.setTimestamp(1, now);
                    ps.setLong(2, revision[0]++);
                    ps.setTimestamp(3, now);
                    ps.setObject(4, id);
                });
        jdbc.batchUpdate("update visit set deleted_at = ?, client_updated_at = ?, revision = ?, received_at = ?"
                + " where id = ?", remove, Math.max(1, remove.size()), (ps, id) -> {
                    ps.setTimestamp(1, now);
                    ps.setTimestamp(2, now);
                    ps.setLong(3, revision[0]++);
                    ps.setTimestamp(4, now);
                    ps.setObject(5, id);
                });
    }

    /** Reticks every live hike of the user that names this track. Called by the track's own write. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void retickHikesOf(UUID userId, UUID trackId) {
        List<UUID> hikes = jdbc.queryForList(
                "select id from hike where user_id = ? and track_id = ? and deleted_at is null order by id",
                UUID.class, userId, trackId);
        for (UUID hike : hikes) {
            retick(userId, hike);
        }
    }
}
