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
    void anUnconfiguredStoreStartsButRefusesEveryCall() {
        R2MediaStore unset = new R2MediaStore(new MediaProperties(null, null, null, null));

        assertThatThrownBy(() -> unset.signPut("k", "text/plain", 1, Duration.ofMinutes(1)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("media storage is not configured");
        assertThatThrownBy(() -> unset.list("")).isInstanceOf(IllegalStateException.class);
    }
}
