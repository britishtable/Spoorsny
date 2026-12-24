package za.kaapspoor.server.account;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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
import za.kaapspoor.server.web.BadRequestException;

/**
 * The one picture an account may have: a small square JPEG the app makes on the device, without the location
 * and camera details of the original. It goes up through a signed link, as a photo does, and is looked at
 * here before anyone is shown it. Who may be given its link is not decided here: only whoever may be given
 * the person's name ({@code PeopleSearchService}).
 */
@Service
public class AvatarService {

    static final long MAX_BYTES = 300_000;
    static final String TOO_BIG = "A picture can be at most 300 KB.";
    static final String NOT_A_PHOTO = "That file isn't a photo.";
    private static final Duration OWN_LINK_TTL = Duration.ofHours(1);
    private static final Duration UPLOAD_TTL = Duration.ofMinutes(15);

    private static final Logger log = LoggerFactory.getLogger(AvatarService.class);

    private final JdbcTemplate jdbc;
    private final MediaStore media;
    private final PictureLinks links;
    private final Verification verification;

    AvatarService(JdbcTemplate jdbc, MediaStore media, PictureLinks links, Verification verification) {
        this.jdbc = jdbc;
        this.media = media;
        this.links = links;
        this.verification = verification;
    }

    static String key(UUID userId, UUID avatarId) {
        return "avatars/" + userId + "/" + avatarId;
    }

    /**
     * A link to a person's picture for one reader, through this server ({@link PictureLinks}, which says why) and
     * good for up to an hour; null when they have none. It checks nothing: only for a caller that has already
     * established the reader may be given the person's name.
     */
    public String url(UUID reader, UUID owner, UUID avatarId) {
        return avatarId == null ? null : links.forReader(reader, owner, avatarId);
    }

    /** The same for an admin looking at a report: it opens though the person is hidden or has blocked them. */
    public String adminUrl(UUID owner, UUID avatarId) {
        return avatarId == null ? null : links.forAdmin(owner, avatarId);
    }

    /** The account's own picture, straight from storage, as its own photos are; null when it has none. */
    public String ownUrl(UUID me) {
        return avatarId(me, "").map(id -> media.signGet(key(me, id), OWN_LINK_TTL).url()).orElse(null);
    }

    /** A signed PUT for a new picture of exactly the declared size. */
    @Transactional(readOnly = true)
    public Signed uploadUrl(UUID me, UUID id, Long bytes) {
        requireActive(me, "");
        verification.require(me);
        if (id == null || bytes == null) {
            throw new BadRequestException("Say how big the picture is, and give it an id.");
        }
        if (bytes < 1 || bytes > MAX_BYTES) {
            throw new BadRequestException(TOO_BIG);
        }
        // The picture in place has been checked: no new link to write over it.
        if (avatarId(me, "").filter(id::equals).isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This picture is already uploaded.");
        }
        return media.signPut(key(me, id), "image/jpeg", bytes, UPLOAD_TTL);
    }

    /** Puts an uploaded picture in place, once its file is seen to be a small JPEG. The one before it goes. */
    @Transactional
    public void set(UUID me, UUID id) {
        requireActive(me, " for update");
        verification.require(me);
        if (id == null) {
            throw new BadRequestException("Say which picture.");
        }
        Optional<UUID> before = avatarId(me, "");
        if (before.filter(id::equals).isPresent()) {
            return;
        }
        String key = key(me, id);
        StoredObject file = media.head(key).orElseThrow(
                () -> new ResponseStatusException(HttpStatus.CONFLICT, "Upload the picture first."));
        if (file.bytes() > MAX_BYTES) {
            deleteNow(key);
            throw new BadRequestException(TOO_BIG);
        }
        if (!isJpeg(key)) {
            deleteNow(key);
            throw new BadRequestException(NOT_A_PHOTO);
        }
        jdbc.update("update app_user set avatar_id = ? where id = ?", id, me);
        before.ifPresent(old -> deleteAfterCommit(key(me, old)));
    }

    /** Takes the account's picture away, if it has one: its owner, an admin, or the account's deletion. */
    @Transactional
    public void clear(UUID userId) {
        Optional<UUID> before = avatarId(userId, " for update");
        if (before.isEmpty()) {
            return;
        }
        jdbc.update("update app_user set avatar_id = null where id = ?", userId);
        deleteAfterCommit(key(userId, before.get()));
    }

    private Optional<UUID> avatarId(UUID userId, String lock) {
        List<UUID> found = jdbc.query("select avatar_id from app_user where id = ?" + lock,
                (rs, n) -> rs.getObject(1, UUID.class), userId);
        return found.isEmpty() ? Optional.empty() : Optional.ofNullable(found.get(0));
    }

    private void requireActive(UUID me, String lock) {
        if (jdbc.queryForList("select id from app_user where id = ? and deleted_at is null" + lock, UUID.class, me)
                .isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }

    /** Every JPEG starts FF D8 FF. */
    private boolean isJpeg(String key) {
        byte[] head = media.firstBytes(key, 3);
        return head.length == 3 && head[0] == (byte) 0xFF && head[1] == (byte) 0xD8 && head[2] == (byte) 0xFF;
    }

    private void deleteAfterCommit(String key) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                deleteNow(key);
            }
        });
    }

    private void deleteNow(String key) {
        try {
            media.delete(key);
        } catch (RuntimeException e) {
            log.warn("Could not delete picture {}; the sweep will retry", key, e);
        }
    }
}
