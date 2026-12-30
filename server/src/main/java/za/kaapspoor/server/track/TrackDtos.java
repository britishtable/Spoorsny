package za.kaapspoor.server.track;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class TrackDtos {

    private TrackDtos() {}

    private static final String TERRAIN = "What the figures were measured on and how, as the app numbers it: 100 for each"
            + " edition of the map's terrain, plus the way of measuring. A greater one is never replaced by a lesser when"
            + " a device puts figures right. Null when not from the map, or from an app that does not say.";

    public enum Source { IMPORTED, RECORDED }

    /** Everything the client may set. Required fields are checked by the service (a missing one is a 400). */
    /** The size of the gzipped file about to be uploaded: the signed URL accepts exactly this many bytes. */
    public record UploadRequest(@io.swagger.v3.oas.annotations.media.Schema(requiredMode =
            io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) Long bytes) {}

    public record TrackWrite(
            @Schema(requiredMode = REQUIRED) String name,
            @Schema(requiredMode = REQUIRED) Source source,
            @Schema(requiredMode = REQUIRED) Instant addedAt,
            @Schema(types = {"string", "null"}, format = "date-time") Instant startedAt,
            @Schema(types = {"string", "null"}, format = "date-time") Instant endedAt,
            @Schema(requiredMode = REQUIRED) Double distanceM,
            @Schema(types = {"integer", "null"}) Integer ascentM,
            @Schema(types = {"integer", "null"}) Integer movingS,
            double[] bbox,
            double[][][] line,
            @Schema(types = {"integer", "null"}, description = TERRAIN) Integer terrain,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted) {}

    /** The server's current state of one track. Always carries every field; the nullable ones are null, not absent. */
    public record Track(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String name,
            @Schema(requiredMode = REQUIRED) Source source,
            @Schema(requiredMode = REQUIRED) Instant addedAt,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant startedAt,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant endedAt,
            @Schema(requiredMode = REQUIRED) double distanceM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}) Integer ascentM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}) Integer movingS,
            @Schema(requiredMode = REQUIRED) double[] bbox,
            @Schema(requiredMode = REQUIRED) double[][][] line,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, description = TERRAIN) Integer terrain,
            @Schema(requiredMode = REQUIRED) long fileBytes,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted,
            @Schema(requiredMode = REQUIRED) long revision) {}

    public record TrackChanges(
            @Schema(requiredMode = REQUIRED) List<Track> tracks,
            @Schema(requiredMode = REQUIRED) long next,
            @Schema(requiredMode = REQUIRED) boolean hasMore) {}
}
