package za.kaapspoor.server.hikemap;

import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.hike.HikeAccess;
import za.kaapspoor.server.media.LinkSigner;

/**
 * Links to a hike's map picture, made as the links to other people's photos are ({@code PhotoLinks}) and for the same
 * reasons, but always to this server, for the hike's owner too: a link straight to storage could not be stopped. A
 * link names one upload, so it never opens a later picture, and {@link MapPictures} asks whether that one is still
 * current each time it is opened.
 */
@Component
class MapPictureLinks {

    private static final Duration LIFE = Duration.ofHours(1);

    private final LinkSigner signer;
    private final String apiBaseUrl;
    private final Clock clock;
    private final JdbcTemplate jdbc;
    private final HikeAccess access;

    MapPictureLinks(@Value("${kaapspoor.jwt-secret}") String base64Secret,
            @Value("${kaapspoor.api-base-url}") String apiBaseUrl, Clock clock, JdbcTemplate jdbc, HikeAccess access) {
        this.signer = new LinkSigner(base64Secret, "map picture links v1");
        this.apiBaseUrl = apiBaseUrl.replaceAll("/+$", "");
        this.clock = clock;
        this.jdbc = jdbc;
        this.access = access;
    }

    String forReader(UUID reader, UUID hikeId, UUID fileId) {
        long expires = clock.instant().plus(LIFE).getEpochSecond();
        return apiBaseUrl + "/api/v1/hikes/" + hikeId + "/map-picture/shared/" + fileId + "?expires=" + expires
                + "&reader=" + signer.seal(reader.toString(), context(hikeId, fileId, expires));
    }

    /** False for a link that is not ours or has run out, or whose reader may no longer see the hike. */
    boolean opens(UUID hikeId, UUID fileId, long expires, String sealedReader) {
        return clock.instant().getEpochSecond() < expires
                && signer.unseal(sealedReader, context(hikeId, fileId, expires))
                        .map(UUID::fromString).filter(reader -> maySee(reader, hikeId)).isPresent();
    }

    private boolean maySee(UUID reader, UUID hikeId) {
        return !jdbc.queryForList("select id from app_user where id = ? and deleted_at is null", UUID.class, reader).isEmpty()
                && access.canView(reader, hikeId);
    }

    private static String context(UUID hikeId, UUID fileId, long expires) {
        return hikeId + "/" + fileId + "/" + expires;
    }
}
