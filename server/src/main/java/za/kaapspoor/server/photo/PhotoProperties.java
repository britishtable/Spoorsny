package za.kaapspoor.server.photo;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code kaapspoor.photos.*}: how many photos one person may add to one of their hikes, and how many bytes
 * of photos (both sizes) one account may keep. Every account gets the free number until premium exists
 * (owner, 2026-12-21).
 */
@ConfigurationProperties("kaapspoor.photos")
public record PhotoProperties(
        @DefaultValue("20") int perHikeFree,
        @DefaultValue("100") int perHikePremium,
        @DefaultValue("500000000") long accountBytes,
        /**
         * Whether people who may see a hike also get its photos. Off until plan 5 (friends see hikes), which
         * also has to keep photos inside a hike's hidden ends to its owner. The privacy page says owner-only.
         */
        @DefaultValue("false") boolean shared) {}
