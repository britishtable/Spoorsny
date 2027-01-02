package za.kaapspoor.server.photo;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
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
import za.kaapspoor.server.media.MediaStore;
import za.kaapspoor.server.media.MediaStore.Signed;
import za.kaapspoor.server.media.MediaStore.StoredObject;
import za.kaapspoor.server.photo.PhotoDtos.PhotoChanges;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.premium.PremiumDtos.PremiumLimits;
import za.kaapspoor.server.premium.PremiumService;
import za.kaapspoor.server.photo.PhotoDtos.PhotoUpload;
import za.kaapspoor.server.photo.PhotoDtos.PhotoUploadRequest;
import za.kaapspoor.server.photo.PhotoDtos.PhotoWrite;
import za.kaapspoor.server.web.BadRequestException;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

@Service
public class PhotoService {

    private static final Logger log = LoggerFactory.getLogger(PhotoService.class);

    static final int MAX_DESCRIPTION = 500;
    static final int MAX_SIDE = 4000;
    static final long MAX_FULL_BYTES = 3_000_000;
    static final long MAX_THUMB_BYTES = 300_000;
    static final int MAX_PAGE = 500;
    // The same as LineFiles's, copied rather than shared.
    static final Duration UPLOAD_TTL = Duration.ofMinutes(15);
    static final Duration DOWNLOAD_TTL = Duration.ofHours(1);
    static final String CONTENT_TYPE = "image/jpeg";
    public static final String FULL = "full";
    public static final String THUMB = "thumb";

    private final PhotoRepository photos;
    private final MediaStore media;
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final PhotoProperties properties;
    private final PhotoAccess access;
    private final Verification verification;
    private final PhotoLinks links;
    private final RateLimits limits;
    private final PremiumService premium;

    PhotoService(PhotoRepository photos, MediaStore media, JdbcTemplate jdbc, Clock clock, PhotoProperties properties,
            PhotoAccess access, Verification verification, PhotoLinks links, RateLimits limits,
            PremiumService premium) {
        this.premium = premium;
        this.limits = limits;
        this.links = links;
        this.verification = verification;
        this.photos = photos;
        this.media = media;
        this.jdbc = jdbc;
        this.clock = clock;
        this.properties = properties;
        this.access = access;
    }

    public static String key(UUID userId, UUID photoId, String size) {
        return "photos/" + userId + "/" + photoId + "/" + size;
    }

    /** How many photos this person may add to one hike, or one place, as their plan is now. */
    public int perHikeLimit(UUID userId) {
        return premium.limits(userId).photosPerHike();
    }

    /**
     * Signed PUTs for a photo's two files, each of exactly the declared size, under the rules of a line's file: a
     * verified account only, sizes within the caps, and a recorded photo re-signed only when storage has
     * lost one of its files (so its checked files can't be swapped afterwards).
     */
    @Transactional(readOnly = true)
    public PhotoUpload uploadUrls(UUID userId, UUID id, PhotoUploadRequest r) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        // Storage costs money: only an account that has proven itself may put files in it. The app keeps
        // the photo and tries again later.
        verification.require(userId);
        // Only then counted: an unconfirmed account's tries leave its allowance whole.
        limits.hit(Limit.PHOTO_UPLOAD_URL_ACCOUNT, userId.toString());
        if (r == null || (r.hikeId() == null) == (r.visitId() == null) || r.fullBytes() == null
                || r.thumbBytes() == null) {
            throw new BadRequestException("Say which hike or place the photo is on and how big its two files are.");
        }
        if (r.fullBytes() < 1 || r.thumbBytes() < 1) {
            throw new BadRequestException("A photo's files can't be empty.");
        }
        if (r.fullBytes() > MAX_FULL_BYTES) {
            throw new BadRequestException("A photo can be at most 3 MB.");
        }
        if (r.thumbBytes() > MAX_THUMB_BYTES) {
            throw new BadRequestException("A thumbnail can be at most 300 KB.");
        }
        Optional<Photo> found = photos.findById(id);
        if (found.isPresent() && (!found.get().getUserId().equals(userId) || found.get().isTombstone())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This photo id is already in use.");
        }
        if (found.isPresent()) {
            if (media.head(key(userId, id, FULL)).isPresent() && media.head(key(userId, id, THUMB)).isPresent()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "This photo is already uploaded.");
            }
        } else {
            requireUnderLimit(userId, r.hikeId(), r.visitId());
        }
        long bytes = r.fullBytes() + r.thumbBytes();
        // Putting back a file that storage lost adds nothing: an account over its space since premium ended may.
        if (found.isEmpty() || bytes > found.get().getFullBytes() + found.get().getThumbBytes()) {
            requireRoom(userId, id, bytes);
        }
        return new PhotoUpload(
                media.signPut(key(userId, id, FULL), CONTENT_TYPE, r.fullBytes(), UPLOAD_TTL),
                media.signPut(key(userId, id, THUMB), CONTENT_TYPE, r.thumbBytes(), UPLOAD_TTL));
    }

    /**
     * A signed link to one size of a photo, straight to storage for its owner and through this server for
     * anyone else ({@link PhotoLinks}, which says why); 404 for anyone who may not see it, and for any unknown id.
     * Only a verified account gets a link to someone else's photo, as only one may open someone else's hike.
     */
    @Transactional(readOnly = true)
    public Signed fileUrl(UUID viewer, UUID id, String size) {
        if (!FULL.equals(size) && !THUMB.equals(size)) {
            throw new BadRequestException("size is full or thumb.");
        }
        if (!isActive(viewer)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        boolean mine = Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from photo where id = ? and user_id = ?)", Boolean.class, id, viewer));
        if (!mine) {
            // Asked before anything about the photo is: an unverified account learns nothing from the answer.
            verification.require(viewer);
        }
        if (!access.canView(viewer, id)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return mine ? media.signGet(key(viewer, id, size), DOWNLOAD_TTL) : links.forReader(viewer, id, size, DOWNLOAD_TTL);
    }

    /** Whether people who may see a hike are shown its photos at all ({@code kaapspoor.photos.shared}). */
    public boolean shared() {
        return properties.shared();
    }

    /**
     * A link to a photo's thumbnail for one viewer, good for up to an hour, through this server whoever asks. It checks
     * nothing: only for a caller that has already established the viewer may see the photo (the shared hike and the
     * list of friends' hikes).
     */
    public String thumbUrl(UUID viewer, UUID photoId) {
        return links.forReader(viewer, photoId, THUMB, DOWNLOAD_TTL).url();
    }

    /** The same for an admin looking at a report: it opens whoever may see the photo, while the photo is there. */
    public String adminThumbUrl(UUID photoId) {
        return links.forAdmin(photoId, THUMB, DOWNLOAD_TTL).url();
    }

    /**
     * Turns every live photo of a hike into a tombstone, each with its own revision so a changes page can
     * never split them. Called by the hike's own write, in its transaction, which holds the user-row lock.
     */
    @Transactional
    public void tombstoneAllOf(UUID userId, UUID hikeId) {
        tombstone(userId, jdbc.queryForList(
                "select id from photo where user_id = ? and hike_id = ? and deleted_at is null order by id",
                UUID.class, userId, hikeId));
    }

    /**
     * The same for a place ticked by hand: unticking it removes its photos. Called by the visit's own write,
     * in its transaction, which holds the user-row lock.
     */
    @Transactional
    public void tombstoneAllOfVisit(UUID userId, UUID visitId) {
        tombstone(userId, jdbc.queryForList(
                "select id from photo where user_id = ? and visit_id = ? and deleted_at is null order by id",
                UUID.class, userId, visitId));
    }

    private void tombstone(UUID userId, List<UUID> ids) {
        if (ids.isEmpty()) {
            return;
        }
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        long revision = nextRevision(userId, ids.size());
        List<String> keys = new java.util.ArrayList<>();
        for (UUID id : ids) {
            jdbc.update("update photo set deleted_at = ?, description = '', taken_at = null, pin = null,"
                            + " pin_along_m = null, full_bytes = 0, thumb_bytes = 0, revision = ?, received_at = ?"
                            + " where id = ?",
                    java.sql.Timestamp.from(now), revision++, java.sql.Timestamp.from(now), id);
            keys.add(key(userId, id, FULL));
            keys.add(key(userId, id, THUMB));
        }
        deleteObjectsAfterCommit(keys);
    }

    @Transactional
    public PhotoDtos.Photo upsert(UUID userId, UUID id, PhotoWrite w) {
        // Serialise this user's writes (the photo limit is counted under this lock). Also proves the user
        // exists and is not soft-deleted.
        if (!lockActiveUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        validate(w);

        Optional<Photo> found = photos.findById(id);
        if (found.isPresent() && !found.get().getUserId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This photo id is already in use.");
        }
        Instant effective = min(w.updatedAt().truncatedTo(ChronoUnit.MICROS), now);
        if (found.isPresent()) {
            Photo stored = found.get();
            // A stored tombstone is final. An incoming delete skips last-write-wins, but the LWW key
            // never moves backwards.
            if (stored.isTombstone() || (!w.deleted() && stored.getClientUpdatedAt().isAfter(effective))) {
                return toDto(stored);
            }
            if (!w.deleted()) {
                requireSameParent(stored, w);
            }
            if (stored.getClientUpdatedAt().isAfter(effective)) {
                effective = stored.getClientUpdatedAt();
            }
        }

        String fullKey = key(userId, id, FULL);
        String thumbKey = key(userId, id, THUMB);
        if (w.deleted()) {
            deleteObjectsAfterCommit(List.of(fullKey, thumbKey));
            if (found.isEmpty()) {
                // Never recorded here: nothing to keep. Its files (if any) go after commit.
                return new PhotoDtos.Photo(id, w.hikeId(), w.visitId(), "", null, null, null, 0, 0, 0, 0, effective,
                        true, 0);
            }
            Photo photo = found.get();
            photo.tombstone(effective, nextRevision(userId, 1), now);
            photos.saveAndFlush(photo);
            jdbc.update("update photo set pin = null where id = ?", id);
            return toDto(photo);
        }

        // Where a visit's photo is pinned: at its landmark, whatever the phone sent.
        String landmarkWkt = null;
        if (w.visitId() != null) {
            landmarkWkt = requireByHandVisit(userId, w.visitId());
        } else {
            HikeState hike = hikeOf(userId, w.hikeId());
            if (hike == HikeState.MISSING) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Add the hike first.");
            }
            if (hike == HikeState.DELETED) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "That hike has been deleted.");
            }
        }
        if (found.isEmpty()) {
            requireUnderLimit(userId, w.hikeId(), w.visitId());
        }

        Optional<StoredObject> full = media.head(fullKey);
        Optional<StoredObject> thumb = media.head(thumbKey);
        if (full.isEmpty() || thumb.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Upload the photo first.");
        }
        if (full.get().bytes() > MAX_FULL_BYTES) {
            deleteNow(fullKey, thumbKey);
            throw new BadRequestException("A photo can be at most 3 MB.");
        }
        if (thumb.get().bytes() > MAX_THUMB_BYTES) {
            deleteNow(fullKey, thumbKey);
            throw new BadRequestException("A thumbnail can be at most 300 KB.");
        }

        // Other people's browsers load these files as images. Checked when the files are first accepted, and
        // again if storage now holds different ones.
        boolean newFiles = found.isEmpty() || found.get().getFullBytes() != full.get().bytes()
                || found.get().getThumbBytes() != thumb.get().bytes();
        if (newFiles && !(isJpeg(fullKey) && isJpeg(thumbKey))) {
            deleteNow(fullKey, thumbKey);
            throw new BadRequestException(NOT_A_PHOTO);
        }

        if (found.isEmpty()) {
            try {
                requireRoom(userId, id, full.get().bytes() + thumb.get().bytes());
            } catch (ResponseStatusException e) {
                deleteNow(fullKey, thumbKey);
                throw e;
            }
        }

        boolean onVisit = w.visitId() != null;
        String wkt = onVisit ? landmarkWkt : w.pin() == null ? null : "POINT(" + w.pin()[0] + " " + w.pin()[1] + ")";
        Double pinAlongM = onVisit ? null : w.pinAlongM();
        Instant takenAt = w.takenAt() == null ? null : min(w.takenAt().truncatedTo(ChronoUnit.MICROS), now);
        Photo photo = found.orElseGet(() -> new Photo(id, userId, w.hikeId(), w.visitId()));
        photo.apply(w.description() == null ? "" : w.description(), takenAt, wkt, pinAlongM, w.width(),
                w.height(), full.get().bytes(), thumb.get().bytes(), effective, nextRevision(userId, 1), now);
        photo = photos.saveAndFlush(photo);
        jdbc.update("update photo set pin = case when ?::text is null then null"
                + " else ST_GeogFromText(?::text) end where id = ?", wkt, wkt, id);
        return toDto(photo);
    }

    @Transactional(readOnly = true)
    public PhotoChanges changes(UUID userId, long since, int limit) {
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
        List<Photo> page = photos.findByUserIdAndRevisionGreaterThanOrderByRevisionAsc(
                userId, since, Pageable.ofSize(size + 1));
        boolean hasMore = page.size() > size;
        List<Photo> shown = hasMore ? page.subList(0, size) : page;
        long next = shown.isEmpty() ? since : shown.get(shown.size() - 1).getRevision();
        return new PhotoChanges(shown.stream().map(PhotoService::toDto).toList(), next, hasMore);
    }

    /** 409 when the hike or the visit already has as many live photos as one may. */
    private void requireUnderLimit(UUID userId, UUID hikeId, UUID visitId) {
        int limit = perHikeLimit(userId);
        Integer live = jdbc.queryForObject("select count(*) from photo where user_id = ? and deleted_at is null and "
                + (visitId != null ? "visit_id" : "hike_id") + " = ?", Integer.class, userId,
                visitId != null ? visitId : hikeId);
        if (live != null && live >= limit) {
            Integer more = premium.premiumWouldAllow(userId).map(PremiumLimits::photosPerHike)
                    .filter(most -> live < most).orElse(null);
            throw atLimit(visitId != null
                    ? "A place can have at most " + limit + " photos."
                    : "You've added " + limit + " photos, the most for a hike.",
                    visitId != null ? "PLACE" : "HIKE", more);
        }
    }

    /**
     * 409. Where premium would let this very photo on, and the account can get it, the problem says so: {@code limit}
     * is what is full (HIKE, PLACE or ACCOUNT) and {@code premiumAllows} the number premium has there (photos, or for
     * an account bytes). Without the two there is nothing more to be had.
     */
    private static ResponseStatusException atLimit(String detail, String full, Number premiumAllows) {
        ResponseStatusException refused = new ResponseStatusException(HttpStatus.CONFLICT, detail);
        if (premiumAllows != null) {
            refused.getBody().setProperty("limit", full);
            refused.getBody().setProperty("premiumAllows", premiumAllows);
        }
        return refused;
    }

    /** A photo never moves: not to another hike, and not between a hike and a place. */
    private static void requireSameParent(Photo stored, PhotoWrite w) {
        boolean sameHike = java.util.Objects.equals(stored.getHikeId(), w.hikeId());
        boolean sameVisit = java.util.Objects.equals(stored.getVisitId(), w.visitId());
        if (sameHike && sameVisit) {
            return;
        }
        if (stored.getHikeId() != null && w.hikeId() != null && w.visitId() == null) {
            throw new BadRequestException("A photo stays with its hike.");
        }
        throw new BadRequestException("A photo stays where it was added.");
    }

    /**
     * The visit must be the caller's, live and ticked by hand. Returns its landmark's position as WKT.
     * Someone else's visit reads as missing, so a caller learns nothing about other people's ids.
     */
    private String requireByHandVisit(UUID userId, UUID visitId) {
        List<Map<String, Object>> rows = jdbc.queryForList("select v.deleted_at, v.hike_id,"
                + " ST_AsText(l.location::geometry) as at from visit v join landmark l on l.id = v.landmark_id"
                + " where v.id = ? and v.user_id = ?", visitId, userId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Tick the place first.");
        }
        Map<String, Object> row = rows.get(0);
        if (row.get("hike_id") != null) {
            throw new BadRequestException("Photos of a hike's places go on the hike.");
        }
        if (row.get("deleted_at") != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That tick has been removed.");
        }
        return (String) row.get("at");
    }

    static final String NOT_A_PHOTO = "That file isn't a photo.";

    /** Every JPEG starts FF D8 FF. */
    private boolean isJpeg(String key) {
        byte[] head = media.firstBytes(key, 3);
        return head.length == 3 && head[0] == (byte) 0xFF && head[1] == (byte) 0xD8 && head[2] == (byte) 0xFF;
    }

    static final String ACCOUNT_FULL = "Your photos fill the space an account can keep. Delete some to add more.";

    /**
     * 409 when the account's other live photos plus {@code adding} bytes would pass the account's allowance.
     * (Links never recorded aren't counted: the upload-link rate limit bounds those, and the sweep removes them.)
     */
    private void requireRoom(UUID userId, UUID id, long adding) {
        Long stored = jdbc.queryForObject("select coalesce(sum(full_bytes + thumb_bytes), 0) from photo"
                + " where user_id = ? and id <> ? and deleted_at is null", Long.class, userId, id);
        if (stored != null && stored + adding > premium.limits(userId).photoBytes()) {
            throw atLimit(ACCOUNT_FULL, "ACCOUNT", premium.premiumWouldAllow(userId).map(PremiumLimits::photoBytes)
                    .filter(most -> stored + adding <= most).orElse(null));
        }
    }

    private enum HikeState { LIVE, DELETED, MISSING }

    /** Someone else's hike reads as missing, so a caller learns nothing about other people's ids. */
    private HikeState hikeOf(UUID userId, UUID hikeId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select deleted_at from hike where id = ? and user_id = ?", hikeId, userId);
        if (rows.isEmpty()) {
            return HikeState.MISSING;
        }
        return rows.get(0).get("deleted_at") == null ? HikeState.LIVE : HikeState.DELETED;
    }

    /** Takes {@code count} revisions; returns the first. The caller holds the user-row lock. */
    long nextRevision(UUID userId, int count) {
        long last = jdbc.queryForObject(
                "update app_user set photo_revision = photo_revision + ? where id = ? returning photo_revision",
                Long.class, count, userId);
        return last - count + 1;
    }

    void deleteObjectsAfterCommit(List<String> keys) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                deleteNow(keys.toArray(String[]::new));
            }
        });
    }

    private void deleteNow(String... keys) {
        for (String key : keys) {
            try {
                media.delete(key);
            } catch (RuntimeException e) {
                log.warn("Could not delete photo object {}; the sweep will retry", key, e);
            }
        }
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
                    "select photo_revision from app_user where id = ? and deleted_at is null for update",
                    Long.class, userId);
            return true;
        } catch (EmptyResultDataAccessException e) {
            return false;
        }
    }

    private static void validate(PhotoWrite w) {
        if (w.updatedAt() == null) {
            throw new BadRequestException("updatedAt is required.");
        }
        if (w.deleted()) {
            return;
        }
        if ((w.hikeId() == null) == (w.visitId() == null)) {
            throw new BadRequestException("A photo belongs to a hike or to a place you've ticked.");
        }
        if (w.description() != null && w.description().length() > MAX_DESCRIPTION) {
            throw new BadRequestException("A description can be at most " + MAX_DESCRIPTION + " characters.");
        }
        // A visit's photo is pinned at its landmark by the server: what the phone sent for the pin is ignored.
        boolean pinned = w.visitId() == null;
        if (pinned && (w.pin() == null) != (w.pinAlongM() == null)) {
            throw new BadRequestException("A pin needs a position and a distance along the line.");
        }
        if (pinned && w.pin() != null) {
            double[] p = w.pin();
            if (p.length != 2 || !(p[0] >= -180 && p[0] <= 180) || !(p[1] >= -90 && p[1] <= 90)) {
                throw new BadRequestException("A pin is [longitude, latitude] within range.");
            }
            double along = w.pinAlongM();
            if (!(along >= 0 && along <= 5_000_000)) {
                throw new BadRequestException("A pin's distance along the line must be between 0 and 5,000,000 m.");
            }
        }
        if (w.width() == null || w.height() == null || w.width() < 1 || w.height() < 1
                || w.width() > MAX_SIDE || w.height() > MAX_SIDE) {
            throw new BadRequestException("A photo's size must be between 1 and 4,000 pixels.");
        }
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }

    static double[] parsePoint(String wkt) {
        if (wkt == null) {
            return null;
        }
        String inner = wkt.substring(wkt.indexOf('(') + 1, wkt.lastIndexOf(')')).trim();
        String[] parts = inner.split("\\s+");
        return new double[] {Double.parseDouble(parts[0]), Double.parseDouble(parts[1])};
    }

    static PhotoDtos.Photo toDto(Photo p) {
        return new PhotoDtos.Photo(p.getId(), p.getHikeId(), p.getVisitId(), p.getDescription(), p.getTakenAt(),
                parsePoint(p.getPinWkt()), p.getPinAlongM(), p.getWidth(), p.getHeight(), p.getFullBytes(),
                p.getThumbBytes(), p.getClientUpdatedAt(), p.isTombstone(), p.getRevision());
    }
}
