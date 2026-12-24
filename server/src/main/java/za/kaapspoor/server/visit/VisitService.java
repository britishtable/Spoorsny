package za.kaapspoor.server.visit;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.hike.Visibility;
import za.kaapspoor.server.photo.PhotoService;
import za.kaapspoor.server.visit.VisitDtos.VisitChanges;
import za.kaapspoor.server.visit.VisitDtos.VisitWrite;
import za.kaapspoor.server.web.BadRequestException;

/**
 * A person's visits to landmarks ("Been here"). One ticked by hand is the phone's: last write wins and a
 * tombstone is final, as for photos. One ticked by a hike is the server's ({@link VisitTicker}); its owner
 * can only untick it.
 */
@Service
public class VisitService {

    static final int MAX_DESCRIPTION = 500;
    static final int MAX_PAGE = 500;
    static final int EARLIEST_YEAR = 1900;
    private static final ZoneId SA = ZoneId.of("Africa/Johannesburg");
    private static final Pattern DATE = Pattern.compile("(\\d{4})(?:-(\\d{2})(?:-(\\d{2}))?)?");

    static final String BAD_DATE = "A date is a year, a month and year, or a full date.";
    static final String WRONG_DATE = "That date can't be right.";
    static final String UNKNOWN_PLACE = "We don't know that place.";
    static final String HIKES_VISIT = "This place was ticked by your hike. Remove the tick, or tick it yourself.";

    private static final String COLUMNS = "id, user_id, landmark_id, hike_id, visited_on, description, visibility,"
            + " client_updated_at, deleted_at, revision";

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final PhotoService photos;

    VisitService(JdbcTemplate jdbc, Clock clock, PhotoService photos) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.photos = photos;
    }

    private record Row(UUID id, UUID userId, String landmarkId, UUID hikeId, String visitedOn, String description,
            Visibility visibility, Instant clientUpdatedAt, Instant deletedAt, long revision) {

        boolean isTombstone() {
            return deletedAt != null;
        }

        VisitDtos.Visit toDto() {
            return new VisitDtos.Visit(id, landmarkId, hikeId, visitedOn, description, visibility, clientUpdatedAt,
                    isTombstone(), revision);
        }
    }

    private static Row row(ResultSet rs, int n) throws SQLException {
        String visibility = rs.getString("visibility");
        Timestamp deleted = rs.getTimestamp("deleted_at");
        return new Row(rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class),
                rs.getString("landmark_id"), rs.getObject("hike_id", UUID.class), rs.getString("visited_on"),
                rs.getString("description"), visibility == null ? null : Visibility.valueOf(visibility),
                rs.getTimestamp("client_updated_at").toInstant(), deleted == null ? null : deleted.toInstant(),
                rs.getLong("revision"));
    }

    @Transactional
    public VisitDtos.Visit upsert(UUID userId, UUID id, VisitWrite w) {
        // Serialise this user's writes (one by-hand visit per landmark is checked under this lock). Also
        // proves the user exists and is not soft-deleted.
        if (!lockActiveUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        if (w.landmarkId() == null || w.updatedAt() == null) {
            throw new BadRequestException("landmarkId and updatedAt are required.");
        }

        Row stored = jdbc.query("select " + COLUMNS + " from visit where id = ?", VisitService::row, id)
                .stream().findFirst().orElse(null);
        if (stored != null && !stored.userId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This visit id is already in use.");
        }
        if (stored != null && stored.hikeId() != null) {
            return untickHikeVisit(userId, stored, w, now);
        }

        Instant effective = min(w.updatedAt().truncatedTo(ChronoUnit.MICROS), now);
        if (stored != null) {
            // A stored tombstone is final. An incoming delete skips last-write-wins, but the LWW key
            // never moves backwards.
            if (stored.isTombstone() || (!w.deleted() && stored.clientUpdatedAt().isAfter(effective))) {
                return stored.toDto();
            }
            if (!w.deleted() && !stored.landmarkId().equals(w.landmarkId())) {
                throw new BadRequestException("A visit stays with its place.");
            }
            if (stored.clientUpdatedAt().isAfter(effective)) {
                effective = stored.clientUpdatedAt();
            }
        }

        if (w.deleted()) {
            if (stored == null) {
                // Never recorded here: nothing to keep.
                return new VisitDtos.Visit(id, w.landmarkId(), null, null, "", w.visibility(), effective, true, 0);
            }
            // Final and scrubbed: what was said and when goes.
            jdbc.update("update visit set deleted_at = ?, description = '', visited_on = null,"
                            + " client_updated_at = ?, revision = ?, received_at = ? where id = ?",
                    Timestamp.from(now), Timestamp.from(effective), nextRevision(userId, 1), Timestamp.from(now), id);
            // Its photos go with it, each under its own revision; their files follow after commit.
            photos.tombstoneAllOfVisit(userId, id);
            return read(id);
        }

        if (w.visibility() == null) {
            throw new BadRequestException("visibility is required.");
        }
        String description = w.description() == null ? "" : w.description();
        if (description.length() > MAX_DESCRIPTION) {
            throw new BadRequestException("A description can be at most " + MAX_DESCRIPTION + " characters.");
        }
        validateDate(w.visitedOn(), now);

        if (stored == null) {
            if (!isTickable(w.landmarkId())) {
                throw new BadRequestException(UNKNOWN_PLACE);
            }
            Integer already = jdbc.queryForObject("select count(*) from visit where user_id = ? and landmark_id = ?"
                    + " and hike_id is null and deleted_at is null", Integer.class, userId, w.landmarkId());
            if (already != null && already > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "You've already ticked this place.");
            }
            jdbc.update("insert into visit (id, user_id, landmark_id, visited_on, description, visibility,"
                            + " client_updated_at, revision, received_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    id, userId, w.landmarkId(), w.visitedOn(), description, w.visibility().name(),
                    Timestamp.from(effective), nextRevision(userId, 1), Timestamp.from(now));
        } else {
            jdbc.update("update visit set visited_on = ?, description = ?, visibility = ?, client_updated_at = ?,"
                            + " revision = ?, received_at = ? where id = ?",
                    w.visitedOn(), description, w.visibility().name(), Timestamp.from(effective),
                    nextRevision(userId, 1), Timestamp.from(now), id);
        }
        return read(id);
    }

    /**
     * A visit a hike ticked takes one write from its owner: a delete, which unticks it. The untick is
     * remembered ({@code unticked}), so a later recompute of the hike does not bring the visit back.
     */
    private VisitDtos.Visit untickHikeVisit(UUID userId, Row stored, VisitWrite w, Instant now) {
        if (!w.deleted()) {
            throw new BadRequestException(HIKES_VISIT);
        }
        if (stored.isTombstone()) {
            // Already gone. If the line moving away removed it, the untick is still remembered.
            jdbc.update("update visit set unticked = true where id = ? and not unticked", stored.id());
            return stored.toDto();
        }
        jdbc.update("update visit set unticked = true, deleted_at = ?, client_updated_at = ?, revision = ?,"
                        + " received_at = ? where id = ?",
                Timestamp.from(now), Timestamp.from(now), nextRevision(userId, 1), Timestamp.from(now), stored.id());
        return read(stored.id());
    }

    @Transactional(readOnly = true)
    public VisitChanges changes(UUID userId, long since, int limit) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (since < 0) {
            throw new BadRequestException("since must not be negative.");
        }
        if (limit < 1) {
            throw new BadRequestException("limit must be at least 1.");
        }
        int size = Math.min(limit, MAX_PAGE);
        List<Row> page = jdbc.query("select " + COLUMNS + " from visit where user_id = ? and revision > ?"
                + " order by revision asc limit ?", VisitService::row, userId, since, size + 1);
        boolean hasMore = page.size() > size;
        List<Row> shown = hasMore ? page.subList(0, size) : page;
        long next = shown.isEmpty() ? since : shown.get(shown.size() - 1).revision();
        return new VisitChanges(shown.stream().map(Row::toDto).toList(), next, hasMore);
    }

    private VisitDtos.Visit read(UUID id) {
        return jdbc.queryForObject("select " + COLUMNS + " from visit where id = ?", VisitService::row, id).toDto();
    }

    /** A landmark the site lists today that can be ticked: not retired, and not a trailhead. */
    private boolean isTickable(String landmarkId) {
        Integer n = jdbc.queryForObject("select count(*) from landmark where id = ? and retired_at is null"
                + " and kind <> 'trailhead'", Integer.class, landmarkId);
        return n != null && n > 0;
    }

    /** A year, a month and year, or a full date; a real one, from 1900 to today in South Africa. Null is "not remembered". */
    private static void validateDate(String s, Instant now) {
        if (s == null) {
            return;
        }
        Matcher m = DATE.matcher(s);
        if (!m.matches()) {
            throw new BadRequestException(BAD_DATE);
        }
        LocalDate today = now.atZone(SA).toLocalDate();
        int year = Integer.parseInt(m.group(1));
        boolean future;
        try {
            if (m.group(2) == null) {
                future = year > today.getYear();
            } else if (m.group(3) == null) {
                future = YearMonth.of(year, Integer.parseInt(m.group(2))).isAfter(YearMonth.from(today));
            } else {
                future = LocalDate.of(year, Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3))).isAfter(today);
            }
        } catch (DateTimeException e) {
            // The thirteenth month, the thirtieth of February.
            throw new BadRequestException(BAD_DATE);
        }
        if (future || year < EARLIEST_YEAR) {
            throw new BadRequestException(WRONG_DATE);
        }
    }

    /** Takes {@code count} revisions; returns the first. The caller holds the user-row lock. */
    long nextRevision(UUID userId, int count) {
        long last = jdbc.queryForObject(
                "update app_user set visit_revision = visit_revision + ? where id = ? returning visit_revision",
                Long.class, count, userId);
        return last - count + 1;
    }

    private boolean isActive(UUID userId) {
        Integer n = jdbc.queryForObject(
                "select count(*) from app_user where id = ? and deleted_at is null", Integer.class, userId);
        return n != null && n > 0;
    }

    /** Takes the row lock; false when the user is missing or soft-deleted. */
    private boolean lockActiveUser(UUID userId) {
        try {
            jdbc.queryForObject(
                    "select visit_revision from app_user where id = ? and deleted_at is null for update",
                    Long.class, userId);
            return true;
        } catch (EmptyResultDataAccessException e) {
            return false;
        }
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }
}
