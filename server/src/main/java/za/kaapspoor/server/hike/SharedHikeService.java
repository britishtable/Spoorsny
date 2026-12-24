package za.kaapspoor.server.hike;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.DisplayNames;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.Relation;
import za.kaapspoor.server.friends.PeopleSearchService;
import za.kaapspoor.server.hike.ReviewAnswers.Difficulty;
import za.kaapspoor.server.hike.ReviewAnswers.Navigation;
import za.kaapspoor.server.hike.ReviewAnswers.Safety;
import za.kaapspoor.server.hike.ReviewAnswers.Water;
import za.kaapspoor.server.hike.SharedHikeDtos.SharedHike;
import za.kaapspoor.server.hike.SharedHikeDtos.SharedPhoto;
import za.kaapspoor.server.photo.PhotoService;

/**
 * Hikes as other people get them. Every read asks {@link HikeAccess} first, and selects only the columns
 * that may be shown: the notes, the phone's summary and the times a hike started and finished are never
 * read here, so they cannot be sent. Only a verified account may open someone else's hike.
 */
@Service
public class SharedHikeService {

    static final String NOT_FOUND = "We couldn't find that hike.";
    private static final ZoneId SA = ZoneId.of("Africa/Johannesburg");

    /**
     * The track is joined only when it is the hike's owner's and live: hike.track_id has no foreign key.
     * started_at and finished_at are read to work out the day and the time taken, and go no further.
     */
    private static final String ONE = """
            select h.user_id, h.title, h.route_id, h.hiked_on, h.started_at, h.finished_at, h.description,
              h.review_difficulty, h.review_enjoyment, h.review_safety, h.review_safety_note,
              h.review_navigation, h.review_water, h.review_note,
              t.id as track_id, t.distance_m, t.ascent_m, t.moving_s
            from hike h
            left join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null
            where h.id = ? and h.deleted_at is null
            """;

    /**
     * The live photos of some hikes, as :me gets them. Anyone but the owner is not given a photo an admin
     * has hidden, and gets a pin only when it is shown to lie outside the hidden ends: with no track of the
     * owner's own there is nothing to measure against, so no pin is sent.
     */
    private static final String PHOTOS = """
            select p.id, p.hike_id, p.user_id, p.description, p.taken_at, p.width, p.height,
              h.user_id = :me as mine, ST_X(p.pin::geometry) as lon, ST_Y(p.pin::geometry) as lat,
              case when p.pin is null then false
                   when h.user_id = :me then true
                   when t.line is null then false
                   when not h.hide_ends then true
                   when not %s then true
                   else false end as pinned
            from photo p
            join hike h on h.id = p.hike_id and h.user_id = p.user_id
            left join track t on t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null
            where p.hike_id in (:hikes) and p.deleted_at is null
              and (h.user_id = :me or p.hidden_at is null)
            order by p.hike_id, p.taken_at nulls last, p.id
            """.formatted(HiddenEnds.insideSql("p.pin", "t.line"));

    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate named;
    private final PhotoService photoFiles;
    private final HikeAccess access;
    private final SharedLines lines;
    private final PeopleSearchService people;
    private final Verification verification;

    SharedHikeService(JdbcTemplate jdbc, NamedParameterJdbcTemplate named, PhotoService photoFiles, HikeAccess access,
            SharedLines lines, PeopleSearchService people, Verification verification) {
        this.jdbc = jdbc;
        this.named = named;
        this.photoFiles = photoFiles;
        this.access = access;
        this.lines = lines;
        this.people = people;
        this.verification = verification;
    }

    private record Row(UUID owner, String title, String routeId, LocalDate date, Double distanceM, Integer ascentM,
            Integer durationS, String description, HikeDtos.Review review) {}

    @Transactional(readOnly = true)
    public SharedHike hike(UUID me, UUID id) {
        if (!isActive(me)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Optional<Row> found = jdbc.query(ONE, (rs, n) -> row(rs), id).stream().findFirst();
        boolean mine = found.isPresent() && found.get().owner().equals(me);
        if (!mine) {
            // Asked before anything about the hike is: an unverified account learns nothing from the answer.
            verification.require(me);
        }
        if (found.isEmpty() || !access.canView(me, id)) {
            throw notFound();
        }
        Row r = found.get();
        Person person = mine ? self(me) : people.person(me, r.owner()).orElseThrow(SharedHikeService::notFound);
        double[][][] line = lines.lineFor(me, id);
        return new SharedHike(id, person, r.title(), r.routeId(), r.date(), r.distanceM(), r.ascentM(), r.durationS(),
                r.description(), r.review(), line, bbox(line),
                photos(me, List.of(id), true).getOrDefault(id, List.of()), mine);
    }

    /**
     * Each hike's photos in the order they are shown: by when they were taken, a photo with no time last.
     * The caller has already established that :me may see every hike asked for. With sharing switched off
     * only a hike's owner gets any.
     */
    private Map<UUID, List<SharedPhoto>> photos(UUID me, List<UUID> hikeIds, boolean withPins) {
        Map<UUID, List<SharedPhoto>> byHike = new HashMap<>();
        if (hikeIds.isEmpty()) {
            return byHike;
        }
        boolean shared = photoFiles.shared();
        named.query(PHOTOS, new MapSqlParameterSource("me", me).addValue("hikes", hikeIds), rs -> {
            boolean mine = rs.getBoolean("mine");
            if (!mine && !shared) {
                return;
            }
            UUID id = rs.getObject("id", UUID.class);
            double[] pin = withPins && rs.getBoolean("pinned") ? new double[] {rs.getDouble("lon"), rs.getDouble("lat")} : null;
            // When a photo was taken says when the hike set out: its owner's only.
            Instant takenAt = mine ? instant(rs, "taken_at") : null;
            byHike.computeIfAbsent(rs.getObject("hike_id", UUID.class), k -> new ArrayList<>())
                    .add(new SharedPhoto(id, rs.getString("description"), takenAt, pin, rs.getInt("width"),
                            rs.getInt("height"), photoFiles.thumbUrl(rs.getObject("user_id", UUID.class), id)));
        });
        return byHike;
    }

    private static Row row(ResultSet rs) throws SQLException {
        Instant started = instant(rs, "started_at");
        Instant finished = instant(rs, "finished_at");
        LocalDate date = rs.getObject("hiked_on", LocalDate.class);
        if (date == null && finished != null) {
            date = finished.atZone(SA).toLocalDate();
        }
        boolean tracked = rs.getObject("track_id") != null;
        Integer duration = tracked ? (Integer) rs.getObject("moving_s")
                : started != null && finished != null && !finished.isBefore(started)
                        ? (Integer) (int) Math.min(Integer.MAX_VALUE, Duration.between(started, finished).toSeconds())
                        : null;
        return new Row(rs.getObject("user_id", UUID.class), rs.getString("title"), rs.getString("route_id"), date,
                tracked ? (Double) rs.getDouble("distance_m") : null,
                tracked ? (Integer) rs.getObject("ascent_m") : null,
                duration, rs.getString("description"), review(rs));
    }

    private static HikeDtos.Review review(ResultSet rs) throws SQLException {
        String difficulty = rs.getString("review_difficulty");
        Integer enjoyment = (Integer) rs.getObject("review_enjoyment", Integer.class);
        String safety = rs.getString("review_safety");
        String safetyNote = rs.getString("review_safety_note");
        String navigation = rs.getString("review_navigation");
        String water = rs.getString("review_water");
        String note = rs.getString("review_note");
        if (difficulty == null && enjoyment == null && safety == null && safetyNote == null && navigation == null
                && water == null && note == null) {
            return null;
        }
        return new HikeDtos.Review(difficulty == null ? null : Difficulty.valueOf(difficulty), enjoyment,
                safety == null ? null : Safety.valueOf(safety), safetyNote,
                navigation == null ? null : Navigation.valueOf(navigation),
                water == null ? null : Water.valueOf(water), note);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime t = rs.getObject(column, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    /** [west, south, east, north] of the line that is sent, so the box says no more than the line does. */
    static double[] bbox(double[][][] line) {
        if (line == null) {
            return null;
        }
        double west = Double.POSITIVE_INFINITY;
        double south = Double.POSITIVE_INFINITY;
        double east = Double.NEGATIVE_INFINITY;
        double north = Double.NEGATIVE_INFINITY;
        for (double[][] segment : line) {
            for (double[] p : segment) {
                west = Math.min(west, p[0]);
                east = Math.max(east, p[0]);
                south = Math.min(south, p[1]);
                north = Math.max(north, p[1]);
            }
        }
        return west > east ? null : new double[] {west, south, east, north};
    }

    /** The caller as a person, for their own hike: the search query never returns the caller. */
    private Person self(UUID me) {
        String name = jdbc.queryForObject("select display_name from app_user where id = ?", String.class, me);
        return new Person(me, name, DisplayNames.initials(name), 0, Relation.NONE);
    }

    private boolean isActive(UUID userId) {
        Integer n = jdbc.queryForObject(
                "select count(*) from app_user where id = ? and deleted_at is null", Integer.class, userId);
        return n != null && n > 0;
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, NOT_FOUND);
    }
}
