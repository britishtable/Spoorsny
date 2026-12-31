package za.kaapspoor.server.ownroute;

import java.time.Duration;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.media.MediaStore;
import za.kaapspoor.server.media.MediaStore.Signed;
import za.kaapspoor.server.web.BadRequestException;

/**
 * The files of points behind lines: a hike's, by its file_id, and a route to follow's, by its own id. A route that is
 * walked gives its file to the hike as it is, so a file is deleted only once neither has it.
 */
@Component
public class LineFiles {

    private static final Logger log = LoggerFactory.getLogger(LineFiles.class);

    static final long MAX_FILE_BYTES = 5_000_000;
    /** All of one account's files together, hikes' and routes' (about a thousand typical ones). */
    static final long MAX_ACCOUNT_BYTES = 200_000_000;

    private static final Duration UPLOAD_TTL = Duration.ofMinutes(15);
    private static final Duration DOWNLOAD_TTL = Duration.ofHours(1);
    private static final String CONTENT_TYPE = "application/gzip";

    private final MediaStore media;
    private final JdbcTemplate jdbc;

    LineFiles(MediaStore media, JdbcTemplate jdbc) {
        this.media = media;
        this.jdbc = jdbc;
    }

    /** Named for the tracks these once were: no file has moved since. */
    public static String key(UUID userId, UUID fileId) {
        return "tracks/" + userId + "/" + fileId + ".json.gz";
    }

    /** The live hike whose line the file is. No two have the same one (hike_file_idx). */
    public Optional<UUID> hikeWith(UUID userId, UUID fileId) {
        return jdbc.queryForList("select id from hike where user_id = ? and file_id = ? and deleted_at is null",
                UUID.class, userId, fileId).stream().findFirst();
    }

    /**
     * A signed PUT of exactly so many bytes. The file of every live hike and route counts, plus this one: an account
     * cannot fill the bucket. (An upload that is never recorded is not counted here; the per-account limit on upload
     * URLs bounds those, and the daily sweep removes them.)
     */
    public Signed uploadUrl(UUID userId, UUID fileId, long bytes) {
        if (bytes < 1 || bytes > MAX_FILE_BYTES) {
            throw new BadRequestException("Say how big the line's file is: at most 5 MB.");
        }
        if (bytesBut(userId, fileId) + bytes > MAX_ACCOUNT_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Your hikes and routes fill the "
                    + MAX_ACCOUNT_BYTES / 1_000_000 + " MB an account can keep. Delete some to add more.");
        }
        return media.signPut(key(userId, fileId), CONTENT_TYPE, bytes, UPLOAD_TTL);
    }

    public Signed downloadUrl(UUID userId, UUID fileId) {
        return media.signGet(key(userId, fileId), DOWNLOAD_TTL);
    }

    /** What the person's live hikes and routes keep, but for this file. */
    private long bytesBut(UUID userId, UUID fileId) {
        return jdbc.queryForObject("select (select coalesce(sum(file_bytes), 0) from hike where user_id = ? and file_id <> ?)"
                + " + (select coalesce(sum(file_bytes), 0) from own_route where user_id = ? and id <> ?)",
                Long.class, userId, fileId, userId, fileId);
    }

    /**
     * How big the file is, for a hike's line; empty when there is none to have. A hike is saved whatever becomes of
     * its line, so storage that does not answer reads as no file, and so does one too large, which goes.
     */
    public OptionalLong forHike(UUID userId, UUID fileId) {
        Optional<MediaStore.StoredObject> file;
        try {
            file = media.head(key(userId, fileId));
        } catch (RuntimeException e) {
            log.warn("Could not look for the file {} of a hike's line; the hike is saved without it", fileId, e);
            return OptionalLong.empty();
        }
        if (file.isPresent() && file.get().bytes() > MAX_FILE_BYTES) {
            deleteUnused(userId, fileId);
            return OptionalLong.empty();
        }
        return file.isPresent() ? OptionalLong.of(file.get().bytes()) : OptionalLong.empty();
    }

    /** Deletes the file once the write under way commits, unless that write leaves a live hike or route with it. Call it last. */
    public void deleteUnused(UUID userId, UUID fileId) {
        if (Boolean.TRUE.equals(jdbc.queryForObject("select exists (select 1 from hike where user_id = ? and file_id = ?"
                + " and deleted_at is null) or exists (select 1 from own_route where user_id = ? and id = ? and deleted_at is null)",
                Boolean.class, userId, fileId, userId, fileId))) {
            return;
        }
        String key = key(userId, fileId);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                try {
                    media.delete(key);
                } catch (RuntimeException e) {
                    log.warn("Could not delete the file {}; the sweep will retry", key, e);
                }
            }
        });
    }
}
