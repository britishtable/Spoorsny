package za.kaapspoor.server.note;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import za.kaapspoor.server.hike.HikeDtos.HikePlan;

public final class RouteNoteDtos {

    private RouteNoteDtos() {}

    /** Everything the client may set. Required fields are checked by the service (a missing one is a 400). */
    public record RouteNoteWrite(
            @Schema(requiredMode = REQUIRED, description = "Up to 5,000 characters") String notes,
            HikePlan plan,
            @Schema(requiredMode = REQUIRED) Instant updatedAt) {}

    /** The server's current notes for one route. Never shared with anyone. */
    public record RouteNote(
            @Schema(requiredMode = REQUIRED) String routeId,
            @Schema(requiredMode = REQUIRED) String notes,
            @Schema(requiredMode = REQUIRED) HikePlan plan,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) long revision) {}

    public record RouteNoteChanges(
            @Schema(requiredMode = REQUIRED) List<RouteNote> notes,
            @Schema(requiredMode = REQUIRED) long next,
            @Schema(requiredMode = REQUIRED) boolean hasMore) {}
}
