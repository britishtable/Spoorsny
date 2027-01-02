package za.kaapspoor.server.premium;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class PremiumDtos {

    private PremiumDtos() {}

    /** Why premium was given without payment. {@code TESTER} comes only from a tester code. */
    public enum GrantReason { TESTER, SUPPORT, OWNER }

    /** What the account may store, by its plan. */
    public record PremiumLimits(
            @Schema(requiredMode = REQUIRED) int photosPerHike,
            @Schema(requiredMode = REQUIRED) long photoBytes) {}

    /**
     * The answer to "is this account premium?", with what a Premium page needs to explain it.
     *
     * @param until when premium ends if nothing changes; null when not premium, and for a grant with no end
     * @param periodEnd when the subscription itself renews or ends, whatever a grant adds to {@code until}
     * @param canBuy false while a live subscription exists on either side, and whenever buying is not open to this account
     * @param playAvailable this server can hear of purchases made through Google Play; false, the app sells nothing
     * @param testerPrice the account is offered the closed testers' yearly price in place of the ordinary one
     * @param freeRegionChangeFrom when the free offline map may next be changed; null when none is chosen
     * @param regionLimit whether this account, without premium, is held to one free offline map: false when premium
     *     is not open to it (the mode is OFF, or TESTERS and it is neither a closed tester nor an admin). A reader that
     *     finds it missing takes it as false
     * @param endedAt when premium ended, or for a payment on hold when the hold began; null while premium, when the
     *     account never had it, and when {@code regionLimit} is false
     * @param limits what the account may store now
     * @param premiumLimits what it could store with premium; absent when it has premium, or cannot get it
     * @param supporterBadge whether the supporter badge is shown beside its name; absent without a subscription that is
     *     paid for, and then there is nothing to switch
     * @param asOf the server's clock when it answered, so the phone need not trust its own
     */
    public record PremiumResponse(
            @Schema(requiredMode = REQUIRED) boolean premium,
            @Schema(types = {"string", "null"}) Instant until,
            @Schema(types = {"string", "null"}) SubState state,
            @Schema(types = {"string", "null"}) Plan plan,
            @Schema(types = {"string", "null"}) Source source,
            @Schema(requiredMode = REQUIRED) boolean willRenew,
            @Schema(requiredMode = REQUIRED) boolean trial,
            @Schema(types = {"string", "null"}) Instant graceEndsAt,
            @Schema(types = {"string", "null"}) Instant periodEnd,
            @Schema(requiredMode = REQUIRED) boolean canBuy,
            @Schema(requiredMode = REQUIRED) boolean playAvailable,
            @Schema(requiredMode = REQUIRED) boolean foundingTester,
            @Schema(requiredMode = REQUIRED) boolean testerPrice,
            @Schema(requiredMode = REQUIRED) boolean trialAvailable,
            @Schema(types = {"string", "null"}) String freeRegionGroup,
            @Schema(types = {"string", "null"}) Instant freeRegionChangeFrom,
            @Schema(types = {"boolean", "null"}) Boolean regionLimit,
            @Schema(types = {"string", "null"}) Instant endedAt,
            @Schema(requiredMode = REQUIRED) PremiumLimits limits,
            @JsonInclude(JsonInclude.Include.NON_NULL) PremiumLimits premiumLimits,
            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean supporterBadge,
            @Schema(requiredMode = REQUIRED) Instant asOf) {}

    /** Whether to show the supporter badge beside the account's name. */
    public record SupporterBadgeWrite(@Schema(requiredMode = REQUIRED) Boolean show) {}

    /** Whether a phone that is signed out is held to one free offline map. True only when anyone may buy premium. */
    public record PremiumModeResponse(@Schema(requiredMode = REQUIRED) boolean limit) {}

    /** The region group to make the account's free offline map, as the app names it. */
    public record FreeRegionWrite(
            @Schema(requiredMode = REQUIRED, pattern = "^[a-z0-9-]{1,64}$") String group) {}

    /** One subscription as the admin sees it. The cashier's reference is never shown whole. */
    public record AdminSubscription(
            @Schema(requiredMode = REQUIRED) Source source,
            @Schema(requiredMode = REQUIRED) Plan plan,
            @Schema(requiredMode = REQUIRED) SubState state,
            @Schema(requiredMode = REQUIRED) Instant periodEnd,
            @Schema(requiredMode = REQUIRED) boolean willRenew,
            @Schema(requiredMode = REQUIRED) boolean sandbox,
            @Schema(requiredMode = REQUIRED) boolean duplicate,
            @Schema(requiredMode = REQUIRED, description = "The last 6 characters of the cashier's reference")
                    String referenceEnd) {}

    public record Grant(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) GrantReason reason,
            @Schema(types = {"string", "null"}) Instant endsAt,
            @Schema(requiredMode = REQUIRED) String note,
            @Schema(requiredMode = REQUIRED) Instant createdAt,
            @Schema(types = {"string", "null"}) Instant revokedAt) {}

    /** An account's premium as the admin sees it. {@code mode} is the server's setting: OFF ignores everything below. */
    public record AdminAccount(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String displayName,
            @Schema(requiredMode = REQUIRED) String email,
            @Schema(requiredMode = REQUIRED) boolean foundingTester,
            @Schema(types = {"string", "null"}) Instant trialUsedAt,
            @Schema(requiredMode = REQUIRED) PremiumMode mode,
            @Schema(requiredMode = REQUIRED) Entitlement entitlement,
            @Schema(requiredMode = REQUIRED) List<AdminSubscription> subscriptions,
            @Schema(requiredMode = REQUIRED) List<Grant> grants) {}

    /** A subscription in the person's own copy of their data. The reference is cut short: a shared file must not carry it. */
    public record RecordedSubscription(
            @Schema(requiredMode = REQUIRED) Source source,
            @Schema(requiredMode = REQUIRED) Plan plan,
            @Schema(requiredMode = REQUIRED) SubState state,
            @Schema(requiredMode = REQUIRED) Instant startedAt,
            @Schema(requiredMode = REQUIRED) Instant periodEnd,
            @Schema(requiredMode = REQUIRED) boolean willRenew,
            @Schema(requiredMode = REQUIRED) boolean trial,
            @Schema(types = {"string", "null"}) Instant graceEndsAt,
            @Schema(requiredMode = REQUIRED) boolean sandbox,
            @Schema(requiredMode = REQUIRED, description = "The last 6 characters of the cashier's reference")
                    String referenceEnd) {}

    public record RecordedGrant(
            @Schema(requiredMode = REQUIRED) GrantReason reason,
            @Schema(types = {"string", "null"}) Instant endsAt,
            @Schema(requiredMode = REQUIRED) String note,
            @Schema(requiredMode = REQUIRED) Instant createdAt,
            @Schema(types = {"string", "null"}) Instant revokedAt) {}

    public record RecordedTesterCode(
            @Schema(requiredMode = REQUIRED) String code,
            @Schema(requiredMode = REQUIRED) Instant usedAt) {}

    /** Something a cashier told the server about the account, and when. */
    public record RecordedBillingEvent(
            @Schema(requiredMode = REQUIRED) Source source,
            @Schema(requiredMode = REQUIRED) String type,
            @Schema(requiredMode = REQUIRED) Instant receivedAt) {}

    /** Everything kept about one account's premium. Who gave a grant is left out: that is about someone else. */
    public record PremiumRecord(
            @Schema(requiredMode = REQUIRED) boolean foundingTester,
            @Schema(types = {"string", "null"}) Instant trialUsedAt,
            @Schema(types = {"string", "null"}) String freeRegionGroup,
            @Schema(types = {"string", "null"}) Instant freeRegionChosenAt,
            @Schema(requiredMode = REQUIRED) boolean showSupporterBadge,
            @Schema(requiredMode = REQUIRED) List<RecordedSubscription> subscriptions,
            @Schema(requiredMode = REQUIRED) List<RecordedGrant> grants,
            @Schema(requiredMode = REQUIRED) List<RecordedTesterCode> testerCodes,
            @Schema(requiredMode = REQUIRED) List<RecordedBillingEvent> billingEvents) {}

    /** Whose account to look up. The email must match exactly, once trimmed and lower-cased. */
    public record AccountLookUp(@Schema(requiredMode = REQUIRED) String email) {}

    /** {@code reason} is SUPPORT or OWNER. {@code endsAt} absent gives premium with no end. */
    public record GrantWrite(
            @Schema(requiredMode = REQUIRED) UUID userId,
            @Schema(requiredMode = REQUIRED) GrantReason reason,
            @Schema(types = {"string", "null"}) Instant endsAt,
            @Schema(types = {"string", "null"}, maxLength = 200) String note) {}

    /** A code a closed tester uses once. {@code used} is how many accounts have. */
    public record TesterCode(
            @Schema(requiredMode = REQUIRED) String code,
            @Schema(requiredMode = REQUIRED) String label,
            @Schema(requiredMode = REQUIRED) int maxUses,
            @Schema(requiredMode = REQUIRED) int used,
            @Schema(requiredMode = REQUIRED) Instant expiresAt,
            @Schema(requiredMode = REQUIRED) Instant grantEndsAt) {}

    public record TesterCodeWrite(
            @Schema(requiredMode = REQUIRED, minLength = 1, maxLength = 60) String label,
            @Schema(requiredMode = REQUIRED, minimum = "1", maximum = "500") Integer maxUses,
            @Schema(requiredMode = REQUIRED) Instant expiresAt,
            @Schema(requiredMode = REQUIRED) Instant grantEndsAt) {}

    public record TesterCodeUse(@Schema(requiredMode = REQUIRED) String code) {}
}
