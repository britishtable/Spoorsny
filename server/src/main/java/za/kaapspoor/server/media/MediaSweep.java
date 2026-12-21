package za.kaapspoor.server.media;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Catches the files nothing points at: an upload that never got its record, a delete whose storage call
 * failed, an account removed while storage was down. Objects younger than a day are left alone, since
 * a file is uploaded before its record is written.
 */
@Component
public class MediaSweep {

    private static final Logger log = LoggerFactory.getLogger(MediaSweep.class);

    static final String TRACKS = "tracks/";
    private static final String SUFFIX = ".json.gz";
    static final Duration MIN_AGE = Duration.ofHours(24);

    private final MediaStore media;
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private volatile boolean notedUnconfigured;

    MediaSweep(MediaStore media, JdbcTemplate jdbc, Clock clock) {
        this.media = media;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /** The scheduled entry point: does nothing, quietly, where media storage isn't configured. */
    @Scheduled(initialDelay = 10 * 60 * 1000L, fixedDelay = 24 * 60 * 60 * 1000L)
    int scheduledSweep() {
        try {
            return sweep();
        } catch (IllegalStateException e) {
            if (!notedUnconfigured) {
                notedUnconfigured = true;
                log.info("Media sweep skipped: {}", e.getMessage());
            }
            return 0;
        }
    }

    /** @return how many objects were deleted */
    public int sweep() {
        return sweep(new HashSet<>(jdbc.query(
                "select user_id, id from track where deleted_at is null",
                (rs, n) -> TRACKS + rs.getObject(1) + "/" + rs.getObject(2) + ".json.gz")));
    }

    /** Sweeps with a live set read earlier; each candidate is checked again just before it goes. */
    int sweep(Set<String> live) {
        Instant cutoff = clock.instant().minus(MIN_AGE);
        int deleted = 0;
        for (MediaStore.StoredObject o : media.list(TRACKS)) {
            if (live.contains(o.key()) || !o.lastModified().isBefore(cutoff) || liveNow(o.key())) {
                continue;
            }
            try {
                media.delete(o.key());
                deleted++;
            } catch (RuntimeException e) {
                log.warn("Media sweep could not delete {}; it will try again tomorrow", o.key(), e);
            }
        }
        if (deleted > 0) {
            log.info("Media sweep deleted {} orphaned objects", deleted);
        }
        return deleted;
    }

    /** Whether a live track row points at this key now: one may have been saved since the live set was read. */
    private boolean liveNow(String key) {
        UUID[] ids = ids(key);
        return ids != null && Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from track where user_id = ? and id = ? and deleted_at is null)",
                Boolean.class, ids[0], ids[1]));
    }

    /** The user and track id of a key shaped tracks/{user}/{id}.json.gz, or null for any other key. */
    private static UUID[] ids(String key) {
        if (!key.startsWith(TRACKS) || !key.endsWith(SUFFIX)) {
            return null;
        }
        String[] parts = key.substring(TRACKS.length(), key.length() - SUFFIX.length()).split("/", -1);
        if (parts.length != 2) {
            return null;
        }
        try {
            return new UUID[] {UUID.fromString(parts[0]), UUID.fromString(parts[1])};
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
