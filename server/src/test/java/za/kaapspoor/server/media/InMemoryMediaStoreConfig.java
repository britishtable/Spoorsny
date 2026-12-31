package za.kaapspoor.server.media;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/** Replaces the application's media store with one that keeps objects in memory. */
@TestConfiguration
public class InMemoryMediaStoreConfig {

    public static class InMemoryMediaStore implements MediaStore {
        private final Map<String, StoredObject> objects = new TreeMap<>();
        public boolean failing;
        /** Storage does not answer when it is asked what it has. */
        public boolean unreachable;
        /** The Content-Length each upload URL was signed for, by key. */
        public final Map<String, Long> signedBytes = new java.util.concurrent.ConcurrentHashMap<>();

        /** How each object starts, by key. A planted object starts as a JPEG does unless a test says otherwise. */
        private final Map<String, byte[]> heads = new java.util.concurrent.ConcurrentHashMap<>();
        static final byte[] JPEG_HEAD = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0};

        public void put(String key, long bytes, Instant lastModified) {
            objects.put(key, new StoredObject(key, bytes, lastModified));
            heads.put(key, JPEG_HEAD);
        }

        /** Says what an already planted object's first bytes are. */
        public void putHead(String key, byte[] head) {
            heads.put(key, head);
        }

        @Override
        public byte[] firstBytes(String key, int n) {
            byte[] head = objects.containsKey(key) ? heads.getOrDefault(key, new byte[0]) : new byte[0];
            return java.util.Arrays.copyOf(head, Math.min(n, head.length));
        }

        /** As long as the planted object says, starting with its first bytes. */
        @Override
        public Optional<StoredFile> open(String key) {
            StoredObject o = objects.get(key);
            if (o == null) return Optional.empty();
            byte[] body = java.util.Arrays.copyOf(heads.get(key), (int) o.bytes());
            return Optional.of(new StoredFile(new java.io.ByteArrayInputStream(body), body.length));
        }

        public Set<String> keys() {
            return Set.copyOf(objects.keySet());
        }

        @Override
        public Signed signPut(String key, String contentType, long contentLength, Duration ttl) {
            signedBytes.put(key, contentLength);
            return new Signed("https://media.test/put/" + key, Map.of("Content-Type", contentType), Instant.now().plus(ttl));
        }

        @Override
        public Signed signGet(String key, Duration ttl) {
            return new Signed("https://media.test/get/" + key, Map.of(), Instant.now().plus(ttl));
        }

        @Override
        public Optional<StoredObject> head(String key) {
            if (unreachable) throw new IllegalStateException("media storage is down");
            return Optional.ofNullable(objects.get(key));
        }

        @Override
        public void put(String key, String contentType, byte[] body) {
            objects.put(key, new StoredObject(key, body.length, Instant.now()));
            heads.put(key, body);
        }

        @Override
        public void delete(String key) {
            if (failing) throw new IllegalStateException("media storage is down");
            objects.remove(key);
            heads.remove(key);
        }

        @Override
        public List<StoredObject> list(String prefix) {
            return new ArrayList<>(objects.values().stream().filter(o -> o.key().startsWith(prefix)).toList());
        }
    }

    @Bean
    @Primary
    public InMemoryMediaStore inMemoryMediaStore() {
        return new InMemoryMediaStore();
    }
}
