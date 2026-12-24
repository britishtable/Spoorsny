package za.kaapspoor.server.moderation;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

public final class ModerationDtos {

    private ModerationDtos() {}

    /** VISIT exists for later; reporting one is refused for now. */
    public enum TargetType { USER, HIKE, VISIT, PHOTO, COMMENT }

    public enum Reason { SPAM, ABUSE, PHOTO, LOCATION, OTHER }

    public enum Resolution { HIDDEN, DISMISSED, PICTURE_REMOVED }

    public record ContentReportWrite(
            @NotNull @Schema(requiredMode = REQUIRED) TargetType targetType,
            @NotNull @Schema(requiredMode = REQUIRED) UUID targetId,
            @NotNull @Schema(requiredMode = REQUIRED) Reason reason,
            @Size(max = 1000) @Schema(types = {"string", "null"}, maxLength = 1000) String note) {}

    /**
     * One report as the admin sees it. {@code targetUserId} is the reported person (a hike's owner).
     * {@code excerpt} is, for a hike, its title, the start of its description and its review's note, each on
     * its own line; for a photo its description; for a comment its text, as it was when reported while
     * the report is open; and empty for a person. {@code photoThumbUrl} is a signed link to a reported photo's
     * thumbnail, and null for anything else. {@code avatarUrl} is a signed link to a reported person's picture,
     * and null for anything else or when they have none.
     */
    public record AdminReport(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) TargetType targetType,
            @Schema(requiredMode = REQUIRED) UUID targetId,
            @Schema(types = {"string", "null"}) UUID targetUserId,
            @Schema(requiredMode = REQUIRED) String targetUserName,
            @Schema(requiredMode = REQUIRED) String reporterName,
            @Schema(requiredMode = REQUIRED) Reason reason,
            @Schema(requiredMode = REQUIRED) String note,
            @Schema(requiredMode = REQUIRED) Instant createdAt,
            @Schema(types = {"string", "null"}) Instant resolvedAt,
            @Schema(types = {"string", "null"}) Resolution resolution,
            @Schema(requiredMode = REQUIRED) int reportsOnTarget,
            @Schema(requiredMode = REQUIRED) String excerpt,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String photoThumbUrl,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String avatarUrl) {}
}
