package za.kaapspoor.server.premium;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** {@code kaapspoor.premium.*}. The mode is deployment config (KAAPSPOOR_PREMIUM_MODE); unset, it is OFF. */
@ConfigurationProperties("kaapspoor.premium")
public record PremiumProperties(
        @DefaultValue("OFF") PremiumMode mode,
        @DefaultValue("20") int freePhotosPerHike,
        @DefaultValue("100") int premiumPhotosPerHike,
        @DefaultValue("500000000") long freePhotoBytes,
        @DefaultValue("5000000000") long premiumPhotoBytes) {}
