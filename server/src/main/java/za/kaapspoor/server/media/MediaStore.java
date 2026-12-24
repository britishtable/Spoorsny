package za.kaapspoor.server.media;

import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Object storage for tracks and photos. The server signs URLs; clients move the bytes. */
public interface MediaStore {
    record Signed(String url, Map<String, String> headers, Instant expiresAt) {}

    record StoredObject(String key, long bytes, Instant lastModified) {}

    /** An open file: whoever asked for it closes the body. */
    record StoredFile(InputStream body, long bytes) {}

    /**
     * A PUT that only accepts a body of exactly {@code contentLength} bytes: the length is signed, so storage
     * refuses any other. (Browsers set Content-Length from the body themselves, so it is not in the headers.)
     */
    Signed signPut(String key, String contentType, long contentLength, Duration ttl);

    Signed signGet(String key, Duration ttl);

    /**
     * A GET signed as of the top of the hour {@code now} is in, and good for two hours from then: whoever asks
     * within the hour gets the same link, so a picture shown in many lists is fetched once, and the link does
     * not say when it was asked for.
     */
    Signed signGetStable(String key, Instant now);

    Optional<StoredObject> head(String key);

    /** The first {@code n} bytes of the object (fewer when it is shorter), asked for as a range; empty when it is absent. */
    byte[] firstBytes(String key, int n);

    /** The whole object, read as it is consumed; empty when it is absent. */
    Optional<StoredFile> open(String key);

    /** No error when the object is absent. */
    void delete(String key);

    /** Every object under the prefix, across all pages. */
    List<StoredObject> list(String prefix);
}
