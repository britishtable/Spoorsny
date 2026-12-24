package za.kaapspoor.server.visit;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** {@code kaapspoor.visits.*}. */
@ConfigurationProperties("kaapspoor.visits")
public record VisitProperties(
        /**
         * Whether anyone but its owner may see a visit, under the rule in {@link VisitAccess}. Off until
         * friends can see places (plan 5c), which is when the privacy page stops saying "only you".
         */
        @DefaultValue("false") boolean shared) {}
