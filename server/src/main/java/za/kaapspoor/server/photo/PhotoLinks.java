package za.kaapspoor.server.photo;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.media.LinkSigner;
import za.kaapspoor.server.media.MediaStore.Signed;

/**
 * Links to someone else's photo. They lead to this server ({@link SharedPhotoFileController}), not to storage:
 * storage answers with a Last-Modified header, the second the photo was uploaded, and has no way to leave it
 * out. A link works for whoever holds it until it runs out, as a storage link does, and holds no owner's id.
 */
@Component
public class PhotoLinks {

    private final LinkSigner signer;
    private final String apiBaseUrl;
    private final Clock clock;

    PhotoLinks(@Value("${kaapspoor.jwt-secret}") String base64Secret,
            @Value("${kaapspoor.api-base-url}") String apiBaseUrl, Clock clock) {
        this.signer = new LinkSigner(base64Secret, "photo links v1");
        this.apiBaseUrl = apiBaseUrl.replaceAll("/+$", "");
        this.clock = clock;
    }

    Signed sign(UUID photoId, String size, Duration ttl) {
        Instant expires = Instant.ofEpochSecond(clock.instant().plus(ttl).getEpochSecond());
        String url = apiBaseUrl + "/api/v1/photos/" + photoId + "/shared/" + size
                + "?expires=" + expires.getEpochSecond()
                + "&signature=" + signer.sign(text(photoId, size, expires.getEpochSecond()));
        return new Signed(url, Map.of(), expires);
    }

    boolean valid(UUID photoId, String size, long expires, String signature) {
        return clock.instant().getEpochSecond() < expires
                && signer.matches(text(photoId, size, expires), signature);
    }

    private static String text(UUID photoId, String size, long expires) {
        return photoId + "/" + size + "/" + expires;
    }
}
