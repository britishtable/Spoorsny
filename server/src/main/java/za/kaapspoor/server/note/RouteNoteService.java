package za.kaapspoor.server.note;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.hike.HikeDtos.HikePlan;
import za.kaapspoor.server.note.RouteNoteDtos.RouteNote;
import za.kaapspoor.server.note.RouteNoteDtos.RouteNoteChanges;
import za.kaapspoor.server.note.RouteNoteDtos.RouteNoteWrite;
import za.kaapspoor.server.route.RouteRepository;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Route notes follow the hikes' rules: last write wins on the client's clock (clamped to the
 * server's now), each change takes the next number in the person's own sequence, and the feed
 * returns the changes after a number. A note is cleared by writing it empty; there is nothing to
 * tombstone, as the key is the route.
 */
@Service
public class RouteNoteService {

    static final int MAX_NOTES = 5000;
    static final int MAX_PLAN_ID = 200;
    static final int MAX_PAGE = 500;

    private final RouteRepository routes;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;

    RouteNoteService(RouteRepository routes, JdbcTemplate jdbc, ObjectMapper json, Clock clock) {
        this.routes = routes;
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    @Transactional
    public RouteNote upsert(UUID userId, String routeId, RouteNoteWrite w) {
        // The same row lock as hike writes and account deletion: none can land half-way through.
        try {
            jdbc.queryForObject("select note_revision from app_user where id = ? and deleted_at is null for update",
                    Long.class, userId);
        } catch (EmptyResultDataAccessException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (w.notes() == null || w.updatedAt() == null) {
            throw new BadRequestException("notes and updatedAt are required.");
        }
        if (w.notes().length() > MAX_NOTES) {
            throw new BadRequestException("Notes can be at most " + MAX_NOTES + " characters.");
        }
        if (!routes.existsById(routeId)) {
            throw new BadRequestException("That route does not exist.");
        }
        HikePlan p = w.plan();
        if (p != null && (tooLong(p.approach()) || tooLong(p.main()) || tooLong(p.exit()))) {
            throw new BadRequestException("Plan route ids can be at most " + MAX_PLAN_ID + " characters.");
        }

        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        Instant effective = w.updatedAt().truncatedTo(ChronoUnit.MICROS);
        if (effective.isAfter(now)) effective = now;
        List<RouteNote> stored = find(userId, routeId);
        if (!stored.isEmpty() && stored.get(0).updatedAt().isAfter(effective)) {
            return stored.get(0);
        }
        long revision = jdbc.queryForObject(
                "update app_user set note_revision = note_revision + 1 where id = ? returning note_revision",
                Long.class, userId);
        jdbc.update("""
                insert into route_note (user_id, route_id, notes, plan, client_updated_at, revision, received_at)
                values (?, ?, ?, cast(? as jsonb), ?, ?, ?)
                on conflict (user_id, route_id) do update set notes = excluded.notes, plan = excluded.plan,
                    client_updated_at = excluded.client_updated_at, revision = excluded.revision,
                    received_at = excluded.received_at
                """, userId, routeId, w.notes(), planJson(p), Timestamp.from(effective), revision, Timestamp.from(now));
        return find(userId, routeId).get(0);
    }

    @Transactional(readOnly = true)
    public RouteNoteChanges changes(UUID userId, long since, int limit) {
        Integer active = jdbc.queryForObject(
                "select count(*) from app_user where id = ? and deleted_at is null", Integer.class, userId);
        if (active == null || active == 0) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (since < 0) {
            throw new BadRequestException("since must not be negative.");
        }
        if (limit < 1) {
            throw new BadRequestException("limit must be at least 1.");
        }
        int size = Math.min(limit, MAX_PAGE);
        List<RouteNote> page = jdbc.query(
                "select * from route_note where user_id = ? and revision > ? order by revision limit ?",
                this::row, userId, since, size + 1);
        boolean hasMore = page.size() > size;
        List<RouteNote> shown = hasMore ? page.subList(0, size) : page;
        long next = shown.isEmpty() ? since : shown.get(shown.size() - 1).revision();
        return new RouteNoteChanges(shown, next, hasMore);
    }

    private List<RouteNote> find(UUID userId, String routeId) {
        return jdbc.query("select * from route_note where user_id = ? and route_id = ?", this::row, userId, routeId);
    }

    private RouteNote row(ResultSet rs, int n) throws SQLException {
        String plan = rs.getString("plan");
        try {
            return new RouteNote(rs.getString("route_id"), rs.getString("notes"),
                    plan == null ? null : json.readValue(plan, HikePlan.class),
                    rs.getTimestamp("client_updated_at").toInstant(), rs.getLong("revision"));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("A stored plan could not be read.", e);
        }
    }

    private String planJson(HikePlan p) {
        if (p == null) return null;
        try {
            return json.writeValueAsString(p);
        } catch (JsonProcessingException e) {
            throw new BadRequestException("That plan could not be read.");
        }
    }

    private static boolean tooLong(String s) {
        return s != null && s.length() > MAX_PLAN_ID;
    }
}
