package za.kaapspoor.server.photo;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.media.LinkSigner;
import za.kaapspoor.server.media.MediaStore.Signed;

/**
 * Links to someone else's photo. They lead to this server ({@link SharedPhotoFileController}), not to storage:
 * storage answers with a Last-Modified header, the second the photo was uploaded, and has no way to leave it
 * out. A link holds no owner's id. It holds, sealed, the id of the reader it was made for, who is asked about again
 * each time it is opened: so it works for whoever has it until it runs out, but no longer than that reader may see
 * the photo.
 */
@Component
public class PhotoLinks {

    /** Stands where a reader's id does: an admin sees a reported photo whoever else may. */
    private static final String ADMIN = "admin";

    private final LinkSigner signer;
    private final String apiBaseUrl;
    private final Clock clock;
    private final JdbcTemplate jdbc;
    private final PhotoAccess access;

    PhotoLinks(@Value("${kaapspoor.jwt-secret}") String base64Secret,
            @Value("${kaapspoor.api-base-url}") String apiBaseUrl, Clock clock, JdbcTemplate jdbc, PhotoAccess access) {
        this.signer = new LinkSigner(base64Secret, "photo links v2");
        this.apiBaseUrl = apiBaseUrl.replaceAll("/+$", "");
        this.clock = clock;
        this.jdbc = jdbc;
        this.access = access;
    }

    Signed forReader(UUID reader, UUID photoId, String size, Duration ttl) {
        return link(reader.toString(), photoId, size, ttl);
    }

    Signed forAdmin(UUID photoId, String size, Duration ttl) {
        return link(ADMIN, photoId, size, ttl);
    }

    private Signed link(String reader, UUID photoId, String size, Duration ttl) {
        Instant expires = Instant.ofEpochSecond(clock.instant().plus(ttl).getEpochSecond());
        String url = apiBaseUrl + "/api/v1/photos/" + photoId + "/shared/" + size
                + "?expires=" + expires.getEpochSecond()
                + "&reader=" + signer.seal(reader, context(photoId, size, expires.getEpochSecond()));
        return new Signed(url, Map.of(), expires);
    }

    /** Whose photo the link opens now; empty for a link that is not ours, has run out, or whose reader may no longer see it. */
    Optional<UUID> ownerFor(UUID photoId, String size, long expires, String sealedReader) {
        if (clock.instant().getEpochSecond() >= expires) {
            return Optional.empty();
        }
        return signer.unseal(sealedReader, context(photoId, size, expires))
                .filter(reader -> reader.equals(ADMIN) || maySee(UUID.fromString(reader), photoId))
                .flatMap(reader -> jdbc.queryForList("select user_id from photo where id = ? and deleted_at is null",
                        UUID.class, photoId).stream().findFirst());
    }

    private boolean maySee(UUID reader, UUID photoId) {
        return !jdbc.queryForList("select id from app_user where id = ? and deleted_at is null", UUID.class, reader).isEmpty()
                && access.canView(reader, photoId);
    }

    private static String context(UUID photoId, String size, long expires) {
        return photoId + "/" + size + "/" + expires;
    }
}
