package za.kaapspoor.server.premium;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;

/**
 * What an account has right now.
 *
 * @param until when premium ends if nothing changes; null when not premium, or for a grant with no end
 * @param state the subscription's state; null (with plan and source) when the account has no live
 *     subscription, as when premium comes from a grant alone
 * @param periodEnd when that subscription renews or ends, whatever a grant adds to {@code until}; past, when its
 *     payment failed or its renewal has not been heard of yet
 * @param paid true only for a subscription past its trial that is no test purchase: the supporter badge's rule
 */
public record Entitlement(
        @Schema(requiredMode = REQUIRED) boolean premium,
        @Schema(types = {"string", "null"}) Instant until,
        @Schema(types = {"string", "null"}) SubState state,
        @Schema(types = {"string", "null"}) Plan plan,
        @Schema(types = {"string", "null"}) Source source,
        @Schema(requiredMode = REQUIRED) boolean willRenew,
        @Schema(requiredMode = REQUIRED) boolean trial,
        @Schema(types = {"string", "null"}) Instant graceEndsAt,
        @Schema(types = {"string", "null"}) Instant periodEnd,
        @Schema(requiredMode = REQUIRED) boolean paid) {

    static final Entitlement NONE = new Entitlement(false, null, null, null, null, false, false, null, null, false);
}
