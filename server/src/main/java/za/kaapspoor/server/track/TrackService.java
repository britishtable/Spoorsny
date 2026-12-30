package za.kaapspoor.server.track;

import za.kaapspoor.server.account.Verification;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.locationtech.jts.geom.MultiLineString;
import org.locationtech.jts.io.ParseException;
import org.locationtech.jts.io.WKTReader;
import org.locationtech.jts.io.WKTWriter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.hikemap.MapPictures;
import za.kaapspoor.server.media.MediaStore;
import za.kaapspoor.server.media.MediaStore.Signed;
import za.kaapspoor.server.track.TrackDtos.TrackChanges;
import za.kaapspoor.server.track.TrackDtos.TrackWrite;
import za.kaapspoor.server.visit.VisitTicker;
import za.kaapspoor.server.web.BadRequestException;

@Service
public class TrackService {

    private static final Logger log = LoggerFactory.getLogger(TrackService.class);

    static final int MAX_NAME = 120;
    public static final double MAX_DISTANCE_M = 5_000_000;
    public static final int MAX_ASCENT_M = 100_000;
    static final int MAX_MOVING_S = 30 * 24 * 60 * 60;
    static final int MAX_TERRAIN = 10_000;
    static final int MAX_POINTS = 2000;
    static final long MAX_FILE_BYTES = 5_000_000;
    /** All of one account's track files together (about a thousand typical tracks). */
    static final long MAX_ACCOUNT_BYTES = 200_000_000;
    static final int MAX_PAGE = 500;
    static final Duration UPLOAD_TTL = Duration.ofMinutes(15);
    static final Duration DOWNLOAD_TTL = Duration.ofHours(1);
    static final String CONTENT_TYPE = "application/gzip";

    private final TrackRepository tracks;
    private final MediaStore media;
    private final JdbcTemplate jdbc;
    private final Clock clock;

    private final Verification verification;
    private final VisitTicker ticker;
    private final MapPictures mapPictures;

    TrackService(TrackRepository tracks, MediaStore media, JdbcTemplate jdbc, Clock clock, Verification verification,
            VisitTicker ticker, MapPictures mapPictures) {
        this.mapPictures = mapPictures;
        this.verification = verification;
        this.ticker = ticker;
        this.tracks = tracks;
        this.media = media;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    static String key(UUID userId, UUID id) {
        return "tracks/" + userId + "/" + id + ".json.gz";
    }

    @Transactional(readOnly = true)
    public Signed uploadUrl(UUID userId, UUID id, Long bytes) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        // Storage costs money: only an account that has proven itself may put files in it. The app keeps
        // the track and tries again later, so it goes up once the address is verified.
        verification.require(userId);
        Optional<Track> found = tracks.findById(id);
        if (found.isPresent() && (!found.get().getUserId().equals(userId) || found.get().isTombstone())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This track id is already in use.");
        }
        if (bytes == null) {
            // I5: an app from before sizes were sent. It stops sending a track for good on a 400 or 409, and backs
            // off and retries on anything else, so this keeps the track waiting until the app is updated.
            throw new ResponseStatusException(HttpStatus.UPGRADE_REQUIRED, "Update Spoorsny to upload this track.");
        }
        if (bytes < 1 || bytes > MAX_FILE_BYTES) {
            throw new BadRequestException("Say how big the track file is: at most 5 MB.");
        }
        // Every live track's file counts, plus this one: an account cannot fill the bucket. (An upload that is
        // never recorded is not counted here; the per-account limit on upload URLs bounds those, and the daily
        // sweep removes them.)
        Long stored = jdbc.queryForObject("select coalesce(sum(file_bytes), 0) from track where user_id = ? and id <> ?",
                Long.class, userId, id);
        if (stored != null && stored + bytes > MAX_ACCOUNT_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Your tracks fill the " + MAX_ACCOUNT_BYTES / 1_000_000 + " MB an account can keep. Delete some to add more.");
        }
        return media.signPut(key(userId, id), CONTENT_TYPE, bytes, UPLOAD_TTL);
    }

    @Transactional(readOnly = true)
    public Signed fileUrl(UUID userId, UUID id) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Track t = tracks.findById(id)
                .filter(x -> x.getUserId().equals(userId) && !x.isTombstone())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        return media.signGet(key(userId, t.getId()), DOWNLOAD_TTL);
    }

    @Transactional
    public TrackDtos.Track upsert(UUID userId, UUID id, TrackWrite w) {
        // Serialise this user's writes. Also proves the user exists and is not soft-deleted.
        if (!lockActiveUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        validate(w);

        Optional<Track> found = tracks.findById(id);
        if (found.isPresent() && !found.get().getUserId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This track id is already in use.");
        }
        // To the millisecond, as the app keeps it: it sends a copy put right with the time it was given, and that must
        // not read as older than the copy it is of. Rows from before this may hold microseconds.
        Instant effective = min(w.updatedAt(), now).truncatedTo(ChronoUnit.MILLIS);
        if (found.isPresent()) {
            Track stored = found.get();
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
        String objectKey = key(userId, id);
        long fileBytes = 0;
        if (!w.deleted()) {
            var object = media.head(objectKey)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "Upload the track file first."));
            fileBytes = object.bytes();
            if (fileBytes > MAX_FILE_BYTES) {
                try {
                    media.delete(objectKey);
                } catch (RuntimeException e) {
                    log.warn("Could not delete oversized track object {}; the sweep will retry", objectKey, e);
                }
                throw new BadRequestException("A track file can be at most 5 MB.");
            }
        }
        String wkt = w.line() == null || w.deleted()
                ? null : new WKTWriter().write(TrackLines.toGeography(w.line()));
        long revision = jdbc.queryForObject(
                "update app_user set track_revision = track_revision + 1 where id = ? returning track_revision",
                Long.class, userId);
        Track track = found.orElseGet(() -> new Track(id, userId));
        Instant addedAt = min(w.addedAt().truncatedTo(ChronoUnit.MICROS), now);
        track.apply(w, fileBytes, wkt, addedAt, effective, revision, now);
        track = tracks.saveAndFlush(track);
        jdbc.update("update track set line = case when ?::text is null then null"
                + " else ST_GeogFromText(?::text) end where id = ?", wkt, wkt, id);
        // The hikes that follow this track tick the places its line passes now.
        ticker.retickHikesOf(userId, id);
        // A picture of the map with the line as it was goes with that line.
        mapPictures.dropStale(userId, null);
        if (w.deleted()) {
            deleteObjectAfterCommit(objectKey);
        }
        return toDto(track);
    }

    @Transactional(readOnly = true)
    public TrackChanges changes(UUID userId, long since, int limit) {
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
        List<Track> page = tracks.findByUserIdAndRevisionGreaterThanOrderByRevisionAsc(
                userId, since, Pageable.ofSize(size + 1));
        boolean hasMore = page.size() > size;
        List<Track> shown = hasMore ? page.subList(0, size) : page;
        long next = shown.isEmpty() ? since : shown.get(shown.size() - 1).getRevision();
        return new TrackChanges(shown.stream().map(TrackService::toDto).toList(), next, hasMore);
    }

    private void deleteObjectAfterCommit(String objectKey) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                try {
                    media.delete(objectKey);
                } catch (RuntimeException e) {
                    log.warn("Could not delete track object {}; the sweep will retry", objectKey, e);
                }
            }
        });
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

    private void validate(TrackWrite w) {
        if (w.name() == null || w.source() == null || w.addedAt() == null || w.distanceM() == null
                || w.updatedAt() == null) {
            throw new BadRequestException("name, source, addedAt, distanceM and updatedAt are required.");
        }
        if (w.name().length() > MAX_NAME) {
            throw new BadRequestException("A track name can be at most " + MAX_NAME + " characters.");
        }
        double d = w.distanceM();
        if (!(d >= 0 && d <= MAX_DISTANCE_M)) {
            throw new BadRequestException("Distance must be between 0 and 5,000,000 m.");
        }
        if (w.ascentM() != null && (w.ascentM() < 0 || w.ascentM() > MAX_ASCENT_M)) {
            throw new BadRequestException("Ascent must be between 0 and 100,000 m.");
        }
        if (w.movingS() != null && (w.movingS() < 0 || w.movingS() > MAX_MOVING_S)) {
            throw new BadRequestException("Moving time must be between 0 and 30 days.");
        }
        if (w.terrain() != null && (w.terrain() < 0 || w.terrain() > MAX_TERRAIN)) {
            throw new BadRequestException("terrain must be between 0 and 10,000.");
        }
        if (w.startedAt() != null && w.endedAt() != null && w.endedAt().isBefore(w.startedAt())) {
            throw new BadRequestException("A track cannot end before it starts.");
        }
        double[] bbox = w.bbox();
        if (bbox != null) {
            if (bbox.length != 4) {
                throw new BadRequestException("bbox must be [west, south, east, north].");
            }
            if (!lonOk(bbox[0]) || !latOk(bbox[1]) || !lonOk(bbox[2]) || !latOk(bbox[3])) {
                throw new BadRequestException("bbox is out of range.");
            }
        }
        double[][][] line = w.line();
        if (line != null) {
            int points = 0;
            for (double[][] segment : line) {
                if (segment == null || segment.length < 2) {
                    throw new BadRequestException("Every line segment needs at least two points.");
                }
                points += segment.length;
                if (points > MAX_POINTS) {
                    throw new BadRequestException("A line can have at most " + MAX_POINTS + " points.");
                }
                for (double[] p : segment) {
                    if (p == null || p.length != 2 || !lonOk(p[0]) || !latOk(p[1])) {
                        throw new BadRequestException("Every point is [longitude, latitude] within range.");
                    }
                }
            }
        }
    }

    private static boolean lonOk(double v) {
        return v >= -180 && v <= 180;
    }

    private static boolean latOk(double v) {
        return v >= -90 && v <= 90;
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }

    private static TrackDtos.Track toDto(Track t) {
        double[][][] line = null;
        if (t.getLineWkt() != null) {
            try {
                line = TrackLines.fromGeography((MultiLineString) new WKTReader().read(t.getLineWkt()));
            } catch (ParseException e) {
                throw new IllegalStateException("Stored track line is unreadable", e);
            }
        }
        return new TrackDtos.Track(t.getId(), t.getName(), t.getSource(), t.getAddedAt(), t.getStartedAt(),
                t.getEndedAt(), t.getDistanceM(), t.getAscentM(), t.getMovingS(), t.getBbox(), line,
                t.getTerrain(), t.getFileBytes(), t.getClientUpdatedAt(), t.isTombstone(), t.getRevision());
    }
}
