package za.kaapspoor.server.media;

import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Object storage for the files behind lines and for photos. The server signs URLs; clients move the bytes, but for a hike's map picture. */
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

    Optional<StoredObject> head(String key);

    /** The first {@code n} bytes of the object (fewer when it is shorter), asked for as a range; empty when it is absent. */
    byte[] firstBytes(String key, int n);

    /** The whole object, read as it is consumed; empty only when storage says there is no such object. */
    Optional<StoredFile> open(String key);

    /** Stores a small object from memory. */
    void put(String key, String contentType, byte[] body);

    /** No error when the object is absent. */
    void delete(String key);

    /** Every object under the prefix, across all pages. */
    List<StoredObject> list(String prefix);
}
