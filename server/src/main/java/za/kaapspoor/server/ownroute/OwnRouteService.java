package za.kaapspoor.server.ownroute;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.media.MediaStore;
import za.kaapspoor.server.media.MediaStore.Signed;
import za.kaapspoor.server.ownroute.OwnRouteDtos.OwnRouteChanges;
import za.kaapspoor.server.ownroute.OwnRouteDtos.OwnRouteWrite;
import za.kaapspoor.server.web.BadRequestException;

/** Routes to follow, kept for their hiker alone. Their API is still at the address tracks had. */
@Service
public class OwnRouteService {

    private static final Logger log = LoggerFactory.getLogger(OwnRouteService.class);

    static final int MAX_NAME = 120;
    static final int MAX_PAGE = 500;
    static final Duration UPLOAD_TTL = Duration.ofMinutes(15);
    static final Duration DOWNLOAD_TTL = Duration.ofHours(1);
    static final String CONTENT_TYPE = "application/gzip";

    private final OwnRouteRepository routes;
    private final MediaStore media;
    private final JdbcTemplate jdbc;
    private final Clock clock;

    private final Verification verification;
    private final LineFiles files;

    OwnRouteService(OwnRouteRepository routes, MediaStore media, JdbcTemplate jdbc, Clock clock, Verification verification,
            LineFiles files) {
        this.verification = verification;
        this.files = files;
        this.routes = routes;
        this.media = media;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public Signed uploadUrl(UUID userId, UUID id, Long bytes) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        // Storage costs money: only an account that has proven itself may put files in it. The app keeps
        // the track and tries again later, so it goes up once the address is verified.
        verification.require(userId);
        Optional<OwnRoute> found = routes.findById(id);
        if (found.isPresent() && (!found.get().getUserId().equals(userId) || found.get().isTombstone())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This track id is already in use.");
        }
        if (bytes == null) {
            // I5: an app from before sizes were sent. It stops sending a track for good on a 400 or 409, and backs
            // off and retries on anything else, so this keeps the track waiting until the app is updated.
            throw new ResponseStatusException(HttpStatus.UPGRADE_REQUIRED, "Update Spoorsny to upload this track.");
        }
        if (bytes < 1 || bytes > LineFiles.MAX_FILE_BYTES) {
            throw new BadRequestException("Say how big the track file is: at most 5 MB.");
        }
        // The file of every live hike and route counts, plus this one: an account cannot fill the bucket. (An upload that is
        // never recorded is not counted here; the per-account limit on upload URLs bounds those, and the daily
        // sweep removes them.)
        if (files.bytesBut(userId, id) + bytes > LineFiles.MAX_ACCOUNT_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Your tracks fill the " + LineFiles.MAX_ACCOUNT_BYTES / 1_000_000 + " MB an account can keep. Delete some to add more.");
        }
        return media.signPut(LineFiles.key(userId, id), CONTENT_TYPE, bytes, UPLOAD_TTL);
    }

    @Transactional(readOnly = true)
    public Signed fileUrl(UUID userId, UUID id) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        OwnRoute t = routes.findById(id)
                .filter(x -> x.getUserId().equals(userId) && !x.isTombstone())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        return media.signGet(LineFiles.key(userId, t.getId()), DOWNLOAD_TTL);
    }

    @Transactional
    public OwnRouteDtos.OwnRoute upsert(UUID userId, UUID id, OwnRouteWrite w) {
        // Serialise this user's writes. Also proves the user exists and is not soft-deleted.
        if (!lockActiveUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        validate(w);

        Optional<OwnRoute> found = routes.findById(id);
        if (found.isPresent() && !found.get().getUserId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This track id is already in use.");
        }
        // To the millisecond, as the app keeps it: it sends a copy put right with the time it was given, and that must
        // not read as older than the copy it is of. Rows from before this may hold microseconds.
        Instant effective = min(w.updatedAt(), now).truncatedTo(ChronoUnit.MILLIS);
        if (found.isPresent()) {
            OwnRoute stored = found.get();
            Instant storedAt = stored.getClientUpdatedAt().truncatedTo(ChronoUnit.MILLIS);
            // A stored tombstone is final. An incoming delete skips last-write-wins, but the LWW key
            // never moves backwards.
            if (stored.isTombstone() || (!w.deleted() && storedAt.isAfter(effective))) {
                return toDto(stored);
            }
            if (storedAt.isAfter(effective)) {
                effective = storedAt;
            }
        }
        String objectKey = LineFiles.key(userId, id);
        long fileBytes = 0;
        if (!w.deleted()) {
            var object = media.head(objectKey)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "Upload the track file first."));
            fileBytes = object.bytes();
            if (fileBytes > LineFiles.MAX_FILE_BYTES) {
                try {
                    media.delete(objectKey);
                } catch (RuntimeException e) {
                    log.warn("Could not delete oversized track object {}; the sweep will retry", objectKey, e);
                }
                throw new BadRequestException("A track file can be at most 5 MB.");
            }
        }
        String wkt = w.deleted() ? null : OwnRouteLines.toWkt(w.line());
        long revision = nextRevision(userId);
        OwnRoute route = found.orElseGet(() -> new OwnRoute(id, userId));
        Instant addedAt = min(w.addedAt().truncatedTo(ChronoUnit.MICROS), now);
        route.apply(w, fileBytes, wkt, addedAt, effective, revision, now);
        route = routes.saveAndFlush(route);
        jdbc.update("update own_route set line = ST_GeogFromText(?::text) where id = ?", wkt, id);
        if (w.deleted()) {
            files.deleteUnused(userId, id);
        }
        return toDto(route);
    }

    /**
     * The person walked the route with this file, if they have one: it is deleted, and its file stays, as the hike's.
     * Called in the hike's write, which holds the user-row lock.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void walked(UUID userId, UUID fileId, Instant now) {
        routes.findById(fileId).filter(r -> r.getUserId().equals(userId) && !r.isTombstone()).ifPresent(r -> {
            r.walked(nextRevision(userId), now);
            routes.saveAndFlush(r);
            jdbc.update("update own_route set line = null where id = ?", fileId);
        });
    }

    private long nextRevision(UUID userId) {
        return jdbc.queryForObject(
                "update app_user set track_revision = track_revision + 1 where id = ? returning track_revision",
                Long.class, userId);
    }

    @Transactional(readOnly = true)
    public OwnRouteChanges changes(UUID userId, long since, int limit) {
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
        List<OwnRoute> page = routes.findByUserIdAndRevisionGreaterThanOrderByRevisionAsc(
                userId, since, Pageable.ofSize(size + 1));
        boolean hasMore = page.size() > size;
        List<OwnRoute> shown = hasMore ? page.subList(0, size) : page;
        long next = shown.isEmpty() ? since : shown.get(shown.size() - 1).getRevision();
        return new OwnRouteChanges(shown.stream().map(OwnRouteService::toDto).toList(), next, hasMore);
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
                    "select track_revision from app_user where id = ? and deleted_at is null for update",
                    Long.class, userId);
            return true;
        } catch (EmptyResultDataAccessException e) {
            return false;
        }
    }

    private void validate(OwnRouteWrite w) {
        if (w.name() == null || w.source() == null || w.addedAt() == null || w.distanceM() == null
                || w.updatedAt() == null) {
            throw new BadRequestException("name, source, addedAt, distanceM and updatedAt are required.");
        }
        if (w.name().length() > MAX_NAME) {
            throw new BadRequestException("A track name can be at most " + MAX_NAME + " characters.");
        }
        OwnRouteLines.checkFigures(w.distanceM(), w.ascentM(), null, w.terrain(), "terrain");
        OwnRouteLines.check(w.bbox(), w.line());
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }

    private static OwnRouteDtos.OwnRoute toDto(OwnRoute t) {
        return new OwnRouteDtos.OwnRoute(t.getId(), t.getName(), t.getSource(), t.getAddedAt(),
                t.getDistanceM(), t.getAscentM(), t.getBbox(), OwnRouteLines.fromWkt(t.getLineWkt()),
                t.getTerrain(), t.getFileBytes(), t.getClientUpdatedAt(), t.isTombstone(), t.getRevision());
    }
}
