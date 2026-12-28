package za.kaapspoor.server.hikemap;

import java.net.URI;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.hike.HikeAccess;
import za.kaapspoor.server.hike.SharedLines;
import za.kaapspoor.server.media.MediaStore;
import za.kaapspoor.server.web.BadRequestException;

/**
 * The one picture kept of a hike's map. Its owner's app draws it from the line friends get and sends it with that
 * line's stamp ({@link SharedLines}). It is current only while that is still the hike's stamp:
 *
 * <ul>
 *   <li>triggers (V31) mark it stale in the very transaction that changes the line, and a stale one is never listed
 *       or served;
 *   <li>the write that changed the line then drops the row and its file ({@link #dropStale});
 *   <li>and the stamp itself is worked out again each time the file is asked for.
 * </ul>
 */
@Service
public class MapPictures {

    private static final Logger log = LoggerFactory.getLogger(MapPictures.class);

    static final int MAX_BYTES = 1_000_000;
    /** Every map picture of one account together: about 3,000 hikes at a typical 100 KB each. */
    static final long MAX_ACCOUNT_BYTES = 300_000_000;
    static final String NO_HIKE = "We couldn't find that hike.";
    static final String NOT_A_PICTURE = "That file isn't a JPEG picture of at most 1,280 pixels a side.";
    static final String ACCOUNT_FULL = "Your hikes' map pictures fill the space an account can keep.";
    /** The full account's 409 has this type, so that the app can tell it from the line's. */
    static final URI ACCOUNT_FULL_TYPE = URI.create("urn:spoorsny:map-pictures-full");
    static final String LINE_CHANGED = "The hike's line has changed. Draw its map again.";

    private final JdbcTemplate jdbc;
    private final MediaStore media;
    private final Clock clock;
    private final SharedLines lines;
    private final HikeAccess access;
    private final Verification verification;
    private final MapPictureLinks links;
    private final TransactionTemplate transaction;

    MapPictures(JdbcTemplate jdbc, MediaStore media, Clock clock, SharedLines lines, HikeAccess access,
            Verification verification, MapPictureLinks links, PlatformTransactionManager transactions) {
        this.jdbc = jdbc;
        this.media = media;
        this.clock = clock;
        this.lines = lines;
        this.access = access;
        this.verification = verification;
        this.links = links;
        this.transaction = new TransactionTemplate(transactions);
    }

    public static String key(UUID userId, UUID fileId) {
        return "maps/" + userId + "/" + fileId;
    }

    /**
     * A link to the picture for one reader, good for up to an hour and no longer than the picture is current. It
     * checks nothing: only for a caller that has already established the reader may see the hike.
     */
    public String url(UUID reader, UUID hikeId, UUID fileId) {
        return links.forReader(reader, hikeId, fileId);
    }

    /** Which of the owner's hikes have a current picture. */
    public Set<UUID> current(UUID owner, Collection<UUID> hikeIds) {
        if (hikeIds.isEmpty()) {
            return Set.of();
        }
        return new HashSet<>(jdbc.queryForList(
                "select hike_id from hike_map_picture where user_id = ? and hike_id = any(?) and not stale",
                UUID.class, owner, hikeIds.toArray(UUID[]::new)));
    }

    /** Keeps a picture drawn from the line with this stamp, in place of any before it. */
    public void put(UUID me, UUID hikeId, byte[] image, String stamp) {
        if (jdbc.queryForList("select id from app_user where id = ? and deleted_at is null", UUID.class, me).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        verification.require(me);
        requireStamp(me, hikeId, stamp);
        if (image.length > MAX_BYTES) {
            throw new BadRequestException("A map picture can be at most 1 MB.");
        }
        PictureFile file = PictureFile.read(image).orElseThrow(() -> new BadRequestException(NOT_A_PICTURE));
        requireRoom(me, hikeId, image.length);
        // Under a name of its own and before the lock is taken: a slow store holds up nobody's writes, and the
        // picture in place is left alone until this one replaces it.
        UUID fileId = UUID.randomUUID();
        String key = key(me, fileId);
        media.put(key, PictureFile.CONTENT_TYPE, image);
        try {
            transaction.executeWithoutResult(tx -> record(me, hikeId, fileId, file, image.length, stamp));
        } catch (RuntimeException e) {
            deleteNow(List.of(key));
            throw e;
        }
    }

    private void record(UUID me, UUID hikeId, UUID fileId, PictureFile file, long bytes, String stamp) {
        // The lock every write of a hike or a track takes: the line cannot change between this look and the row.
        if (!lock(me)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        requireStamp(me, hikeId, stamp);
        requireRoom(me, hikeId, bytes);
        List<String> before = jdbc.query("delete from hike_map_picture where hike_id = ? returning file_id",
                (rs, n) -> key(me, rs.getObject(1, UUID.class)), hikeId);
        jdbc.update("insert into hike_map_picture (hike_id, user_id, file_id, stamp, content_type, width, height, bytes,"
                        + " received_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                hikeId, me, fileId, stamp, PictureFile.CONTENT_TYPE, file.width(), file.height(), bytes,
                Timestamp.from(clock.instant()));
        tellPhones(me, List.of(hikeId));
        deleteAfterCommit(before);
    }

    /** 404 unless the hike is the caller's and live; 409 unless the stamp is that of the line its friends get now. */
    private void requireStamp(UUID me, UUID hikeId, String stamp) {
        if (jdbc.queryForList("select id from hike where id = ? and user_id = ? and deleted_at is null", UUID.class,
                hikeId, me).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, NO_HIKE);
        }
        if (stamp == null || stamp.isBlank()) {
            throw new BadRequestException("Say which line the picture was drawn from.");
        }
        if (!stamp.equals(lines.stamp(hikeId))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, LINE_CHANGED);
        }
    }

    /** 409, as for photos, when the account's other map pictures and this one would pass what an account may keep. */
    private void requireRoom(UUID me, UUID hikeId, long adding) {
        Long stored = jdbc.queryForObject(
                "select coalesce(sum(bytes), 0) from hike_map_picture where user_id = ? and hike_id <> ?", Long.class, me, hikeId);
        if (stored != null && stored + adding > MAX_ACCOUNT_BYTES) {
            ResponseStatusException full = new ResponseStatusException(HttpStatus.CONFLICT, ACCOUNT_FULL);
            full.setType(ACCOUNT_FULL_TYPE);
            throw full;
        }
    }

    record Stored(UUID hikeId, UUID owner, UUID fileId) {
        String key() {
            return MapPictures.key(owner, fileId);
        }
    }

    /** The picture for a signed-in viewer; empty when they may not see the hike or it has no current picture. */
    Optional<Stored> forViewer(UUID viewer, UUID hikeId) {
        if (jdbc.queryForList("select id from app_user where id = ? and deleted_at is null", UUID.class, viewer).isEmpty()) {
            return Optional.empty();
        }
        if (jdbc.queryForList("select id from hike where id = ? and user_id = ?", UUID.class, hikeId, viewer).isEmpty()) {
            // Asked before anything about the hike is: an unverified account learns nothing from the answer.
            verification.require(viewer);
        }
        return access.canView(viewer, hikeId) ? stored(hikeId, null) : Optional.empty();
    }

    /** The picture behind a link; empty when the link is no good, or is to a picture that is no longer the current one. */
    Optional<Stored> forLink(UUID hikeId, UUID fileId, long expires, String reader) {
        return links.opens(hikeId, fileId, expires, reader) ? stored(hikeId, fileId) : Optional.empty();
    }

    private record Row(UUID owner, UUID fileId, String stamp) {}

    private Optional<Stored> stored(UUID hikeId, UUID fileId) {
        Optional<Row> found = jdbc.query("select user_id, file_id, stamp from hike_map_picture"
                        + " where hike_id = ? and not stale",
                (rs, n) -> new Row(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getString(3)),
                hikeId).stream().filter(r -> fileId == null || fileId.equals(r.fileId())).findFirst();
        if (found.isEmpty()) {
            return Optional.empty();
        }
        Row r = found.get();
        Stored file = new Stored(hikeId, r.owner(), r.fileId());
        if (!r.stamp().equals(lines.stamp(hikeId))) {
            // No trigger saw this coming: the way lines are cut has changed since.
            forget(file);
            return Optional.empty();
        }
        return Optional.of(file);
    }

    /** Drops a picture found, as it was asked for, to be of another line or without its file: its owner's app draws it again. */
    void forget(Stored file) {
        transaction.executeWithoutResult(tx -> {
            lock(file.owner());
            jdbc.update("update hike_map_picture set stale = true where hike_id = ? and file_id = ?", file.hikeId(), file.fileId());
            dropStale(file.owner(), null);
        });
    }

    /**
     * Deletes the pictures that a write of this person's hikes or tracks has just made stale, with their files once it
     * commits. Called in that write's transaction, which holds the user-row lock.
     *
     * @param written the hike being written, which has its new revision already; null when it is a track
     */
    @Transactional
    public void dropStale(UUID owner, UUID written) {
        List<UUID> hikes = new java.util.ArrayList<>();
        List<String> keys = jdbc.query("delete from hike_map_picture where user_id = ? and stale returning hike_id, file_id",
                (rs, n) -> {
                    hikes.add(rs.getObject(1, UUID.class));
                    return key(owner, rs.getObject(2, UUID.class));
                }, owner);
        hikes.remove(written);
        tellPhones(owner, hikes);
        deleteAfterCommit(keys);
    }

    /** A new revision for each hike, so that its owner's phones hear whether it has a current picture. */
    private void tellPhones(UUID owner, List<UUID> hikes) {
        for (UUID hike : hikes) {
            Long revision = jdbc.queryForObject(
                    "update app_user set hike_revision = hike_revision + 1 where id = ? returning hike_revision",
                    Long.class, owner);
            jdbc.update("update hike set revision = ? where id = ?", revision, hike);
        }
    }

    private boolean lock(UUID userId) {
        return !jdbc.queryForList("select id from app_user where id = ? and deleted_at is null for update", UUID.class,
                userId).isEmpty();
    }

    private void deleteAfterCommit(List<String> keys) {
        if (keys.isEmpty()) {
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                deleteNow(keys);
            }
        });
    }

    private void deleteNow(List<String> keys) {
        for (String key : keys) {
            try {
                media.delete(key);
            } catch (RuntimeException e) {
                log.warn("Could not delete map picture {}; the sweep will retry", key, e);
            }
        }
    }
}
