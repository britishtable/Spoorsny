package za.kaapspoor.server.media;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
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

    /** The files behind hikes' lines and routes to follow, under the name both had once. */
    static final String TRACKS = "tracks/";
    static final String PHOTOS = "photos/";
    static final String AVATARS = "avatars/";
    static final String MAPS = "maps/";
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
        Set<String> live = new HashSet<>(jdbc.query(
                "select user_id, file_id from hike where file_id is not null and deleted_at is null"
                        + " union select user_id, id from own_route where deleted_at is null",
                (rs, n) -> TRACKS + rs.getObject(1) + "/" + rs.getObject(2) + SUFFIX));
        for (String[] ids : jdbc.query("select user_id, id from photo where deleted_at is null",
                (rs, n) -> new String[] {rs.getObject(1).toString(), rs.getObject(2).toString()})) {
            live.add(PHOTOS + ids[0] + "/" + ids[1] + "/full");
            live.add(PHOTOS + ids[0] + "/" + ids[1] + "/thumb");
        }
        live.addAll(jdbc.query("select id, avatar_id from app_user where avatar_id is not null",
                (rs, n) -> AVATARS + rs.getObject(1) + "/" + rs.getObject(2)));
        live.addAll(jdbc.query("select user_id, file_id from hike_map_picture where not stale",
                (rs, n) -> MAPS + rs.getObject(1) + "/" + rs.getObject(2)));
        return sweep(live);
    }

    /** Sweeps with a live set read earlier; each candidate is checked again just before it goes. */
    int sweep(Set<String> live) {
        Instant cutoff = clock.instant().minus(MIN_AGE);
        int deleted = 0;
        List<MediaStore.StoredObject> objects = new ArrayList<>(media.list(TRACKS));
        objects.addAll(media.list(PHOTOS));
        objects.addAll(media.list(AVATARS));
        objects.addAll(media.list(MAPS));
        for (MediaStore.StoredObject o : objects) {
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

    /** Whether a live row points at this key now: one may have been saved since the live set was read. */
    private boolean liveNow(String key) {
        UUID[] line = lineIds(key);
        if (line != null) {
            return Boolean.TRUE.equals(jdbc.queryForObject(
                    "select exists (select 1 from hike where user_id = ? and file_id = ? and deleted_at is null)"
                            + " or exists (select 1 from own_route where user_id = ? and id = ? and deleted_at is null)",
                    Boolean.class, line[0], line[1], line[0], line[1]));
        }
        UUID[] photo = photoIds(key);
        if (photo != null) {
            return Boolean.TRUE.equals(jdbc.queryForObject(
                    "select exists (select 1 from photo where user_id = ? and id = ? and deleted_at is null)",
                    Boolean.class, photo[0], photo[1]));
        }
        UUID[] avatar = pairIds(AVATARS, key);
        if (avatar != null) {
            return Boolean.TRUE.equals(jdbc.queryForObject(
                    "select exists (select 1 from app_user where id = ? and avatar_id = ?)",
                    Boolean.class, avatar[0], avatar[1]));
        }
        UUID[] map = pairIds(MAPS, key);
        if (map != null) {
            return Boolean.TRUE.equals(jdbc.queryForObject(
                    "select exists (select 1 from hike_map_picture where user_id = ? and file_id = ? and not stale)",
                    Boolean.class, map[0], map[1]));
        }
        return false;
    }

    /** The user and file id of a key shaped tracks/{user}/{id}.json.gz, or null for any other key. */
    private static UUID[] lineIds(String key) {
        if (!key.startsWith(TRACKS) || !key.endsWith(SUFFIX)) {
            return null;
        }
        String[] parts = key.substring(TRACKS.length(), key.length() - SUFFIX.length()).split("/", -1);
        return parts.length == 2 ? uuids(parts[0], parts[1]) : null;
    }

    /** The user and photo id of a key shaped photos/{user}/{id}/(full|thumb), or null for any other key. */
    private static UUID[] photoIds(String key) {
        if (!key.startsWith(PHOTOS)) {
            return null;
        }
        String[] parts = key.substring(PHOTOS.length()).split("/", -1);
        if (parts.length != 3 || !(parts[2].equals("full") || parts[2].equals("thumb"))) {
            return null;
        }
        return uuids(parts[0], parts[1]);
    }

    /** The user and picture id of a key shaped {prefix}{user}/{id}, or null for any other key. */
    private static UUID[] pairIds(String prefix, String key) {
        if (!key.startsWith(prefix)) {
            return null;
        }
        String[] parts = key.substring(prefix.length()).split("/", -1);
        return parts.length == 2 ? uuids(parts[0], parts[1]) : null;
    }

    private static UUID[] uuids(String a, String b) {
        try {
            return new UUID[] {UUID.fromString(a), UUID.fromString(b)};
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
