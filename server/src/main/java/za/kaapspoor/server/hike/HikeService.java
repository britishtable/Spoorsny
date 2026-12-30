package za.kaapspoor.server.hike;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.hike.HikeDtos.HikeChanges;
import za.kaapspoor.server.hike.HikeDtos.HikePlan;
import za.kaapspoor.server.hike.HikeDtos.HikeWrite;
import za.kaapspoor.server.hikemap.MapPictures;
import za.kaapspoor.server.photo.PhotoService;
import za.kaapspoor.server.route.RouteRepository;
import za.kaapspoor.server.social.SocialCleanup;
import za.kaapspoor.server.social.SocialDtos;
import za.kaapspoor.server.track.TrackRepository;
import za.kaapspoor.server.visit.VisitTicker;
import za.kaapspoor.server.web.BadRequestException;

@Service
public class HikeService {

    static final int MAX_NOTES = 5000;
    static final int MAX_TITLE = 120;
    static final int MAX_DESCRIPTION = 5000;
    static final int MAX_REVIEW_NOTE = 2000;
    static final int MAX_SAFETY_NOTE = 1000;
    static final int MAX_PLAN_ID = 200;
    static final int MAX_PAGE = 500;
    static final int MAX_SUMMARY_BYTES = 64 * 1024;
    static final LocalDate EARLIEST_DATE = LocalDate.of(1950, 1, 1);
    private static final ZoneId SA = ZoneId.of("Africa/Johannesburg");

    private final HikeRepository hikes;
    private final RouteRepository routes;
    private final TrackRepository tracks;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;
    private final PhotoService photos;
    private final VisitTicker ticker;
    private final SocialCleanup social;
    private final MapPictures mapPictures;

    HikeService(HikeRepository hikes, RouteRepository routes, TrackRepository tracks, JdbcTemplate jdbc,
            ObjectMapper json, Clock clock, PhotoService photos, VisitTicker ticker, SocialCleanup social,
            MapPictures mapPictures) {
        this.mapPictures = mapPictures;
        this.social = social;
        this.photos = photos;
        this.ticker = ticker;
        this.hikes = hikes;
        this.tracks = tracks;
        this.routes = routes;
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    @Transactional
    public HikeDtos.Hike upsert(UUID userId, UUID id, HikeWrite w) {
        // Rule 2: serialise this user's writes. Also proves the user exists and is not soft-deleted (rule 1).
        if (!lockActiveUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        validate(userId, w, now);

        Optional<Hike> found = hikes.findById(id);
        if (found.isPresent() && !found.get().getUserId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This hike id is already in use.");
        }
        // To the millisecond, as the app keeps it: it sends a copy put right with the time it was given, and that must
        // not read as older than the copy it is of. Rows from before this may hold microseconds.
        Instant effective = min(w.updatedAt(), now).truncatedTo(ChronoUnit.MILLIS);
        if (found.isPresent()) {
            Hike stored = found.get();
            Instant storedAt = stored.getClientUpdatedAt().truncatedTo(ChronoUnit.MILLIS);
            // A stored tombstone is final. An incoming delete skips last-write-wins (deletion beats any
            // edit, whichever is newer), but the LWW key never moves backwards.
            if (stored.isTombstone() || (!w.deleted() && storedAt.isAfter(effective))) {
                return toDto(stored, mapPictures.current(userId, List.of(id)));
            }
            if (storedAt.isAfter(effective)) {
                effective = storedAt;
            }
        }
        long revision = jdbc.queryForObject(
                "update app_user set hike_revision = hike_revision + 1 where id = ? returning hike_revision",
                Long.class, userId);
        Hike hike = found.orElseGet(() -> new Hike(id, userId));
        hike.apply(w, effective, revision, now);
        // Flushed, because the ticker reads the hike with SQL.
        hike = hikes.saveAndFlush(hike);
        // What hid the ends, took the track off or deleted the hike took its map picture with it.
        mapPictures.dropStale(userId, id);
        HikeDtos.Hike saved = toDto(hike, mapPictures.current(userId, List.of(id)));
        if (w.deleted()) {
            // The stored hike was live (a stored tombstone returned above): its photos, and what was said on it, go with it.
            photos.tombstoneAllOf(userId, id);
            social.ofTarget(SocialDtos.TargetType.HIKE, id);
        }
        // The places its track passes: ticked once it is finished, and gone with it when it is deleted.
        ticker.retick(userId, id);
        return saved;
    }

    @Transactional(readOnly = true)
    public HikeChanges changes(UUID userId, long since, int limit) {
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
        List<Hike> page = hikes.findByUserIdAndRevisionGreaterThanOrderByRevisionAsc(
                userId, since, Pageable.ofSize(size + 1));
        boolean hasMore = page.size() > size;
        List<Hike> shown = hasMore ? page.subList(0, size) : page;
        long next = shown.isEmpty() ? since : shown.get(shown.size() - 1).getRevision();
        Set<UUID> pictured = mapPictures.current(userId, shown.stream().map(Hike::getId).toList());
        return new HikeChanges(shown.stream().map(h -> toDto(h, pictured)).toList(), next, hasMore);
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
                    "select hike_revision from app_user where id = ? and deleted_at is null for update",
                    Long.class, userId);
            return true;
        } catch (EmptyResultDataAccessException e) {
            return false;
        }
    }

    private void validate(UUID userId, HikeWrite w, Instant now) {
        if (w.notes() == null || w.visibility() == null || w.updatedAt() == null) {
            throw new BadRequestException("notes, visibility and updatedAt are required.");
        }
        if (w.routeId() != null && !routes.existsById(w.routeId())) {
            throw new BadRequestException("That route does not exist.");
        }
        if (w.routeId() == null && !w.deleted() && (w.title() == null || w.title().isBlank())
                && w.trackId() == null) {
            throw new BadRequestException("A hike needs a route, a title or a track.");
        }
        if (w.title() != null && w.title().length() > MAX_TITLE) {
            throw new BadRequestException("A title can be at most " + MAX_TITLE + " characters.");
        }
        if (w.description() != null && w.description().length() > MAX_DESCRIPTION) {
            throw new BadRequestException("A description can be at most " + MAX_DESCRIPTION + " characters.");
        }
        if (w.trackId() != null && tracks.findById(w.trackId())
                .filter(t -> !t.getUserId().equals(userId)).isPresent()) {
            throw new BadRequestException("That track is not yours.");
        }
        if (w.notes().length() > MAX_NOTES) {
            throw new BadRequestException("Notes can be at most " + MAX_NOTES + " characters.");
        }
        if (w.date() != null) {
            LocalDate latest = now.atZone(SA).toLocalDate().plusDays(1);
            if (w.date().isBefore(EARLIEST_DATE) || w.date().isAfter(latest)) {
                throw new BadRequestException("The date must be between 1950-01-01 and tomorrow.");
            }
        }
        if (w.finishedAt() != null) {
            if (w.startedAt() == null) {
                throw new BadRequestException("A finished hike needs a start time.");
            }
            if (w.finishedAt().isBefore(w.startedAt())) {
                throw new BadRequestException("A hike cannot finish before it starts.");
            }
        }
        if (w.review() != null && !w.deleted()) {
            validateReview(w, now);
        }
        HikePlan p = w.plan();
        if (p != null && (tooLong(p.approach()) || tooLong(p.main()) || tooLong(p.exit()))) {
            throw new BadRequestException("Plan route ids can be at most " + MAX_PLAN_ID + " characters.");
        }
        if (w.summary() != null && tooBig(w.summary())) {
            throw new BadRequestException("A hike summary can be at most 64 KB.");
        }
    }

    private boolean tooBig(Map<String, Object> summary) {
        try {
            return json.writeValueAsBytes(summary).length > MAX_SUMMARY_BYTES;
        } catch (JsonProcessingException e) {
            throw new BadRequestException("That summary could not be read.");
        }
    }

    private void validateReview(HikeWrite w, Instant now) {
        HikeDtos.Review r = w.review();
        boolean blankNote = r.note() == null || r.note().isBlank();
        if (r.difficulty() == null && r.enjoyment() == null && r.safety() == null && r.navigation() == null
                && r.water() == null && blankNote) {
            throw new BadRequestException("A review needs at least one answer.");
        }
        if (r.enjoyment() != null && (r.enjoyment() < 1 || r.enjoyment() > 5)) {
            throw new BadRequestException("Enjoyment is a rating from 1 to 5.");
        }
        if ((r.note() != null && r.note().length() > MAX_REVIEW_NOTE)
                || (r.safetyNote() != null && r.safetyNote().length() > MAX_SAFETY_NOTE)) {
            throw new BadRequestException("That review is too long.");
        }
        if (r.safetyNote() != null && r.safety() == null) {
            throw new BadRequestException("Say whether it felt safe before saying what happened.");
        }
        if (w.startedAt() != null && w.finishedAt() == null) {
            throw new BadRequestException("Finish the hike before reviewing it.");
        }
        if (w.date() != null && w.date().isAfter(now.atZone(SA).toLocalDate())) {
            throw new BadRequestException("You can review a hike once it's happened.");
        }
    }

    private static boolean tooLong(String s) {
        return s != null && s.length() > MAX_PLAN_ID;
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }

    private static HikeDtos.Review toReviewDto(HikeReview r) {
        return r == null ? null : new HikeDtos.Review(r.getDifficulty(), r.getEnjoyment(), r.getSafety(),
                r.getSafetyNote(), r.getNavigation(), r.getWater(), r.getNote());
    }

    private static HikeDtos.Hike toDto(Hike h, Set<UUID> pictured) {
        return new HikeDtos.Hike(h.getId(), h.getRouteId(), h.getHikedOn(), h.getNotes(), h.getVisibility(),
                h.getNotesVisibility(), h.getTitle(), h.getDescription(), h.isHideEnds(), h.getTrackId(), h.getPlan(), h.getStartedAt(), h.getFinishedAt(),
                h.getClientUpdatedAt(), h.isTombstone(), h.getRevision(), toReviewDto(h.getReview()),
                h.getSummary(), h.isShareConfirmed(), h.isRouteFirst(), pictured.contains(h.getId()));
    }
}
