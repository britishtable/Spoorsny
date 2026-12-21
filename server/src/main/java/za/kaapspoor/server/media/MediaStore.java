package za.kaapspoor.server.media;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Object storage for tracks and photos. The server signs URLs; clients move the bytes. */
public interface MediaStore {
    record Signed(String url, Map<String, String> headers, Instant expiresAt) {}

    record StoredObject(String key, long bytes, Instant lastModified) {}

    Signed signPut(String key, String contentType, Duration ttl);

    Signed signGet(String key, Duration ttl);

    Optional<StoredObject> head(String key);

    /** No error when the object is absent. */
    void delete(String key);

    /** Every object under the prefix, across all pages. */
    List<StoredObject> list(String prefix);
}
