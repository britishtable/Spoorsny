package za.kaapspoor.server.visit;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import za.kaapspoor.server.hike.Visibility;

public final class VisitDtos {

    private VisitDtos() {}

    /**
     * Everything the client may set, for a visit ticked by hand. For a visit a hike ticked, the only write
     * accepted is {@code deleted: true}, which unticks it.
     */
    public record VisitWrite(
            @Schema(requiredMode = REQUIRED, description = "The landmark's id, '<region>/<slug>'") String landmarkId,
            @Schema(types = {"string", "null"}, description = "YYYY, YYYY-MM or YYYY-MM-DD; null when not remembered")
            String visitedOn,
            @Schema(description = "Up to 500 characters; defaults to empty") String description,
            @Schema(description = "Required unless deleted") Visibility visibility,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted) {}

    /**
     * The server's current state of one visit. hikeId is null for a by-hand visit. For a hike's visit,
     * visitedOn and visibility are null: the hike's apply.
     */
    public record Visit(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String landmarkId,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "uuid") UUID hikeId,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String visitedOn,
            @Schema(requiredMode = REQUIRED) String description,
            @Schema(requiredMode = REQUIRED) Visibility visibility,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted,
            @Schema(requiredMode = REQUIRED) long revision) {}

    public record VisitChanges(
            @Schema(requiredMode = REQUIRED) List<Visit> visits,
            @Schema(requiredMode = REQUIRED) long next,
            @Schema(requiredMode = REQUIRED) boolean hasMore) {}
}
