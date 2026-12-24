package za.kaapspoor.server.photo;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import za.kaapspoor.server.media.MediaStore.Signed;

public final class PhotoDtos {

    private PhotoDtos() {}

    /** Two signed PUTs: the full photo and its thumbnail, both image/jpeg. */
    /** What is about to go up: the photo's hike, or the by-hand visit it is on, and the exact size of each file. */
    public record PhotoUploadRequest(
            @Schema(types = {"string", "null"}, format = "uuid", description = "The hike it is on; exactly one of hikeId and visitId")
            UUID hikeId,
            @Schema(types = {"string", "null"}, format = "uuid", description = "The by-hand visit it is on; exactly one of hikeId and visitId")
            UUID visitId,
            @Schema(requiredMode = REQUIRED, description = "Bytes of the full photo, 1 to 3,000,000") Long fullBytes,
            @Schema(requiredMode = REQUIRED, description = "Bytes of the thumbnail, 1 to 300,000") Long thumbBytes) {}

    public record PhotoUpload(
            @Schema(requiredMode = REQUIRED) Signed full,
            @Schema(requiredMode = REQUIRED) Signed thumb) {}

    /**
     * Everything the client may set. A photo is on a hike or on a place ticked by hand: exactly one of hikeId
     * and visitId. pin is [longitude, latitude] and comes with pinAlongM, or both are null; for a photo on a
     * visit both are ignored, and the server pins it at the landmark. width and height may be left out of a delete.
     */
    public record PhotoWrite(
            @Schema(types = {"string", "null"}, format = "uuid") UUID hikeId,
            @Schema(types = {"string", "null"}, format = "uuid") UUID visitId,
            @Schema(description = "Up to 500 characters; defaults to empty") String description,
            @Schema(types = {"string", "null"}, format = "date-time") Instant takenAt,
            double[] pin,
            @Schema(types = {"number", "null"}) Double pinAlongM,
            @Schema(types = {"integer", "null"}) Integer width,
            @Schema(types = {"integer", "null"}) Integer height,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted) {}

    /** The server's current state of one photo. Always carries every field; the nullable ones are null, not absent. */
    public record Photo(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "uuid") UUID hikeId,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "uuid") UUID visitId,
            @Schema(requiredMode = REQUIRED) String description,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant takenAt,
            @Schema(requiredMode = REQUIRED) double[] pin,
            @Schema(requiredMode = REQUIRED, types = {"number", "null"}) Double pinAlongM,
            @Schema(requiredMode = REQUIRED) int width,
            @Schema(requiredMode = REQUIRED) int height,
            @Schema(requiredMode = REQUIRED) long fullBytes,
            @Schema(requiredMode = REQUIRED) long thumbBytes,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted,
            @Schema(requiredMode = REQUIRED) long revision) {}

    public record PhotoChanges(
            @Schema(requiredMode = REQUIRED) List<Photo> photos,
            @Schema(requiredMode = REQUIRED) long next,
            @Schema(requiredMode = REQUIRED) boolean hasMore) {}
}
