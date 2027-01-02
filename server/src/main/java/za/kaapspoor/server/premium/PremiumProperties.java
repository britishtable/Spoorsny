package za.kaapspoor.server.premium;

import java.time.Instant;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code kaapspoor.premium.*}. The mode is deployment config (KAAPSPOOR_PREMIUM_MODE); unset, it is OFF. How many
 * photos each plan has is {@code kaapspoor.photos.*}.
 *
 * @param testerOfferUntil the last moment a closed tester who never took the tester price is offered it: 30 days
 *     after the public launch (KAAPSPOOR_PREMIUM_TESTER_OFFER_UNTIL). Unset, the offer stays open.
 */
@ConfigurationProperties("kaapspoor.premium")
public record PremiumProperties(
        @DefaultValue("OFF") PremiumMode mode,
        Instant testerOfferUntil) {}
