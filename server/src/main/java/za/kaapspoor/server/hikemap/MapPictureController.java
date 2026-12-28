package za.kaapspoor.server.hikemap;

import io.swagger.v3.oas.annotations.Hidden;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.hikemap.MapPictures.Stored;
import za.kaapspoor.server.media.FileRelay;
import za.kaapspoor.server.media.FileRelay.FileLost;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

/** A finished hike's map as one picture: sent by its owner, and shown to whoever may see the hike. */
@RestController
@RequestMapping("/api/v1/hikes/{id}/map-picture")
public class MapPictureController {

    private final MapPictures pictures;
    private final FileRelay relay;
    private final RateLimits limits;

    MapPictureController(MapPictures pictures, FileRelay relay, RateLimits limits) {
        this.pictures = pictures;
        this.relay = relay;
        this.limits = limits;
    }

    /**
     * Keeps a JPEG or WebP of the caller's own hike's map, at most 1 MB, in place of any before it. {@code stamp} is the
     * one that came with the line it was drawn from ({@code as-friends}); 409 when the hike's line is no longer that one.
     */
    @PutMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void put(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestPart MultipartFile image,
            @RequestPart String stamp) throws IOException {
        limits.hit(Limit.MAP_PICTURE_ACCOUNT, jwt.getSubject());
        pictures.put(UUID.fromString(jwt.getSubject()), id, image.getBytes(), stamp);
    }

    /** The picture, for whoever may see the hike; 404 for anyone else, and when there is none of the line as it is now. */
    @GetMapping("/file")
    @ApiResponse(responseCode = "200", content = {
        @Content(mediaType = "image/jpeg", schema = @Schema(type = "string", format = "binary")),
        @Content(mediaType = "image/webp", schema = @Schema(type = "string", format = "binary"))})
    public void file(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, HttpServletResponse response)
            throws InterruptedException {
        send(pictures.forViewer(UUID.fromString(jwt.getSubject()), id), response);
    }

    /** The file behind a {@link MapPictureLinks} link. No sign-in and not in the API contract, as for photos. */
    @Hidden
    @GetMapping("/shared/{fileId}")
    public void shared(@PathVariable UUID id, @PathVariable UUID fileId, @RequestParam long expires,
            @RequestParam String reader, HttpServletResponse response) throws InterruptedException {
        send(pictures.forLink(id, fileId, expires, reader), response);
    }

    private void send(Optional<Stored> found, HttpServletResponse response) throws InterruptedException {
        Stored file = found.orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        try {
            // Never kept by a browser: once the walker hides the ends, it must not show the old picture from its own store.
            relay.sendUnkept(file.key(), file.contentType(), response);
        } catch (FileLost lost) {
            pictures.forget(file);
            throw lost;
        }
    }
}
