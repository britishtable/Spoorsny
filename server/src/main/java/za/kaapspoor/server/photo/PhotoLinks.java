package za.kaapspoor.server.photo;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.media.MediaStore.Signed;

/**
 * Links to someone else's photo. They lead to this server ({@link SharedPhotoFileController}), not to storage:
 * storage answers with a Last-Modified header, the second the photo was uploaded, and has no way to leave it
 * out. A link works for whoever holds it until it runs out, as a storage link does, and holds no owner's id.
 */
@Component
public class PhotoLinks {

    private static final String HMAC = "HmacSHA256";

    private final SecretKeySpec key;
    private final String apiBaseUrl;
    private final Clock clock;

    PhotoLinks(@Value("${kaapspoor.jwt-secret}") String base64Secret,
            @Value("${kaapspoor.api-base-url}") String apiBaseUrl, Clock clock) {
        // Its own key, made from the server's secret, so a link's signature is never also a token's.
        this.key = new SecretKeySpec(
                hmac(new SecretKeySpec(Base64.getDecoder().decode(base64Secret), HMAC), "photo links v1"), HMAC);
        this.apiBaseUrl = apiBaseUrl.replaceAll("/+$", "");
        this.clock = clock;
    }

    Signed sign(UUID photoId, String size, Duration ttl) {
        Instant expires = Instant.ofEpochSecond(clock.instant().plus(ttl).getEpochSecond());
        String url = apiBaseUrl + "/api/v1/photos/" + photoId + "/shared/" + size
                + "?expires=" + expires.getEpochSecond()
                + "&signature=" + signature(photoId, size, expires.getEpochSecond());
        return new Signed(url, Map.of(), expires);
    }

    boolean valid(UUID photoId, String size, long expires, String signature) {
        return clock.instant().getEpochSecond() < expires
                && MessageDigest.isEqual(signature(photoId, size, expires).getBytes(StandardCharsets.UTF_8),
                        signature.getBytes(StandardCharsets.UTF_8));
    }

    private String signature(UUID photoId, String size, long expires) {
        return HexFormat.of().formatHex(hmac(key, photoId + "/" + size + "/" + expires));
    }

    private static byte[] hmac(SecretKeySpec key, String text) {
        try {
            Mac mac = Mac.getInstance(HMAC);
            mac.init(key);
            return mac.doFinal(text.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HmacSHA256 unavailable", e);
        }
    }
}
