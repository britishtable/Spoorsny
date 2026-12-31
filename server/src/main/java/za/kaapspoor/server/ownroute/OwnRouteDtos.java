package za.kaapspoor.server.ownroute;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class OwnRouteDtos {

    private OwnRouteDtos() {}

    private static final String TERRAIN = "What the figures were measured on and how, as the app numbers it: 100 for each"
            + " edition of the map's terrain, plus the way of measuring. A greater one is never replaced by a lesser when"
            + " a device puts figures right. Null when not from the map, or from an app that does not say.";

    public enum Source { IMPORTED, RECORDED }

    /** The size of the gzipped file about to be uploaded: the signed URL accepts exactly this many bytes. */
    public record UploadRequest(@Schema(requiredMode = REQUIRED) long bytes) {}

    /** Everything the client may set. Required fields are checked by the service (a missing one is a 400). */
    public record OwnRouteWrite(
            @Schema(requiredMode = REQUIRED) String name,
            @Schema(requiredMode = REQUIRED) Source source,
            @Schema(requiredMode = REQUIRED) Instant addedAt,
            @Schema(requiredMode = REQUIRED) Double distanceM,
            @Schema(types = {"integer", "null"}) Integer ascentM,
            double[] bbox,
            double[][][] line,
            @Schema(types = {"integer", "null"}, description = TERRAIN) Integer terrain,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted) {}

    /** The server's current state of one route to follow. Always carries every field; the nullable ones are null, not absent. */
    public record OwnRoute(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String name,
            @Schema(requiredMode = REQUIRED) Source source,
            @Schema(requiredMode = REQUIRED) Instant addedAt,
            @Schema(requiredMode = REQUIRED) double distanceM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}) Integer ascentM,
            @Schema(requiredMode = REQUIRED) double[] bbox,
            @Schema(requiredMode = REQUIRED) double[][][] line,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, description = TERRAIN) Integer terrain,
            @Schema(requiredMode = REQUIRED) long fileBytes,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted,
            @Schema(requiredMode = REQUIRED) long revision) {}

    public record OwnRouteChanges(
            @Schema(requiredMode = REQUIRED) List<OwnRoute> routes,
            @Schema(requiredMode = REQUIRED) long next,
            @Schema(requiredMode = REQUIRED) boolean hasMore) {}
}
