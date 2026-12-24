package za.kaapspoor.server.media;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.URI;
import java.time.Duration;
import org.junit.jupiter.api.Test;

class R2MediaStoreTest {

    private final R2MediaStore store = new R2MediaStore(new MediaProperties(
            "https://acct123.r2.cloudflarestorage.com", "spoorsny-media", "AKIDEXAMPLE", "secretexample"));

    @Test
    void signsAnUploadPathStyleWithTheContentType() {
        MediaStore.Signed signed = store.signPut("tracks/u/t.json.gz", "application/gzip", 4321, Duration.ofMinutes(15));

        URI uri = URI.create(signed.url());
        // The size is part of the signature: storage refuses a body of any other length.
        assertThat(uri.getQuery()).containsPattern("X-Amz-SignedHeaders=[^&]*content-length");
        assertThat(uri.getHost()).isEqualTo("acct123.r2.cloudflarestorage.com");
        assertThat(uri.getPath()).endsWith("/spoorsny-media/tracks/u/t.json.gz");
        assertThat(uri.getQuery()).contains("X-Amz-Expires=900");
        assertThat(signed.headers()).containsEntry("Content-Type", "application/gzip");
        assertThat(signed.expiresAt()).isAfter(java.time.Instant.now());
    }

    @Test
    void signsADownloadForAnHour() {
        MediaStore.Signed signed = store.signGet("tracks/u/t.json.gz", Duration.ofHours(1));

        assertThat(URI.create(signed.url()).getQuery()).contains("X-Amz-Expires=3600");
        assertThat(URI.create(signed.url()).getPath()).endsWith("/spoorsny-media/tracks/u/t.json.gz");
    }

    @Test
    void firstBytesAsksForARangeAndOpenForTheWholeFile() throws Exception {
        java.util.concurrent.atomic.AtomicReference<String> range = new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicReference<String> path = new java.util.concurrent.atomic.AtomicReference<>();
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            range.set(exchange.getRequestHeaders().getFirst("Range"));
            path.set(exchange.getRequestURI().getPath());
            if (exchange.getRequestURI().getPath().endsWith("/missing")) {
                byte[] body = "<Error><Code>NoSuchKey</Code></Error>".getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/xml");
                exchange.sendResponseHeaders(404, body.length);
                exchange.getResponseBody().write(body);
            } else {
                byte[] body = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF};
                exchange.getResponseHeaders().add("Content-Range", "bytes 0-2/5000");
                exchange.sendResponseHeaders(206, body.length);
                exchange.getResponseBody().write(body);
            }
            exchange.close();
        });
        server.start();
        try (R2MediaStore local = new R2MediaStore(new MediaProperties(
                "http://127.0.0.1:" + server.getAddress().getPort(), "spoorsny-media", "AKIDEXAMPLE", "secretexample"))) {
            byte[] head = local.firstBytes("photos/u/p/thumb", 3);

            assertThat(range.get()).isEqualTo("bytes=0-2");
            assertThat(path.get()).isEqualTo("/spoorsny-media/photos/u/p/thumb");
            assertThat(head).containsExactly(0xFF, 0xD8, 0xFF);
            assertThat(local.firstBytes("photos/u/p/missing", 3)).isEmpty();

            MediaStore.StoredFile whole = local.open("photos/u/p/thumb").orElseThrow();
            assertThat(whole.bytes()).isEqualTo(3);
            assertThat(whole.body().readAllBytes()).containsExactly(0xFF, 0xD8, 0xFF);
            assertThat(range.get()).as("the whole file, not a range").isNull();
            assertThat(local.open("photos/u/p/missing")).isEmpty();
        } finally {
            server.stop(0);
        }
    }

    @Test
    void anUnconfiguredStoreStartsButRefusesEveryCall() {
        R2MediaStore unset = new R2MediaStore(new MediaProperties(null, null, null, null));

        assertThatThrownBy(() -> unset.signPut("k", "text/plain", 1, Duration.ofMinutes(1)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("media storage is not configured");
        assertThatThrownBy(() -> unset.list("")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void aStableLinkIsTheSameForTheHourAndGoodForTwo() {
        java.time.Instant top = java.time.Instant.parse("2026-12-24T09:00:00Z");
        MediaStore.Signed early = store.signGetStable("avatars/u/a", top.plusSeconds(5));
        MediaStore.Signed late = store.signGetStable("avatars/u/a", top.plusSeconds(3599));
        MediaStore.Signed next = store.signGetStable("avatars/u/a", top.plusSeconds(3600));

        assertThat(late.url()).isEqualTo(early.url());
        assertThat(next.url()).isNotEqualTo(early.url());
        assertThat(early.expiresAt()).isEqualTo(top.plus(Duration.ofHours(2)));
        // The moment signed is the top of the hour: the link does not say when anyone asked for it.
        assertThat(URI.create(early.url()).getQuery()).contains("X-Amz-Date=20261224T090000Z").contains("X-Amz-Expires=7200");
        assertThat(URI.create(early.url()).getPath()).isEqualTo("/spoorsny-media/avatars/u/a");
    }

    @Test
    void aStableLinkIsSignedAsTheSdkSignsOne() {
        // The SDK's own presigner can't be told the time, so its link is made first and matched at its moment.
        URI sdk = URI.create(store.signGet("avatars/u/a", Duration.ofHours(2)).url());
        var query = java.util.Arrays.stream(sdk.getRawQuery().split("&"))
                .collect(java.util.stream.Collectors.toMap(q -> q.split("=")[0], q -> q.split("=", 2)[1]));
        java.time.Instant at = java.time.LocalDateTime.parse(query.get("X-Amz-Date"),
                java.time.format.DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'")).toInstant(java.time.ZoneOffset.UTC);

        URI ours = URI.create(store.signGetAt("avatars/u/a", at, Duration.ofHours(2)));
        assertThat(ours.getRawQuery().split("&")).containsExactlyInAnyOrder(sdk.getRawQuery().split("&"));
        assertThat(ours.getRawPath()).isEqualTo(sdk.getRawPath());
        assertThat(ours.getAuthority()).isEqualTo(sdk.getAuthority());
    }
}
