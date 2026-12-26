package za.kaapspoor.server.premium;

import java.time.Instant;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code kaapspoor.premium.*}. The mode is deployment config (KAAPSPOOR_PREMIUM_MODE); unset, it is OFF.
 *
 * @param testerOfferUntil the last moment a closed tester who never took the tester price is offered it: 30 days
 *     after the public launch (KAAPSPOOR_PREMIUM_TESTER_OFFER_UNTIL). Unset, the offer stays open.
 */
@ConfigurationProperties("kaapspoor.premium")
public record PremiumProperties(
        @DefaultValue("OFF") PremiumMode mode,
        @DefaultValue("20") int freePhotosPerHike,
        @DefaultValue("100") int premiumPhotosPerHike,
        @DefaultValue("500000000") long freePhotoBytes,
        @DefaultValue("5000000000") long premiumPhotoBytes,
        Instant testerOfferUntil) {}
