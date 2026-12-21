package za.kaapspoor.server.media;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** {@code kaapspoor.media.*}: the R2 endpoint and credentials are deployment config. Unset, no call can be made. */
@ConfigurationProperties("kaapspoor.media")
public record MediaProperties(
        String endpoint,
        @DefaultValue("spoorsny-media") String bucket,
        String accessKeyId,
        String secretAccessKey) {

    boolean configured() {
        return notBlank(endpoint) && notBlank(bucket) && notBlank(accessKeyId) && notBlank(secretAccessKey);
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }
}
