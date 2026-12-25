package za.kaapspoor.server.photo;

import io.swagger.v3.oas.annotations.Hidden;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.media.FileRelay;

/**
 * Hands on the file behind a {@link PhotoLinks} link with none of storage's own headers. The link is the
 * permission, so there is no sign-in (an {@code <img>} sends none), and it is not in the API contract: a
 * client only ever follows a link it was given.
 */
@Hidden
@RestController
class SharedPhotoFileController {

    /** Kept no longer than a profile picture is: after a block, the reader's own browser soon asks again. */
    private static final Duration KEEP = Duration.ofMinutes(10);

    private final PhotoLinks links;
    private final FileRelay relay;

    SharedPhotoFileController(PhotoLinks links, FileRelay relay) {
        this.links = links;
        this.relay = relay;
    }

    @GetMapping("/api/v1/photos/{id}/shared/{size:full|thumb}")
    void file(@PathVariable UUID id, @PathVariable String size, @RequestParam long expires,
            @RequestParam String reader, HttpServletResponse response) throws InterruptedException {
        UUID owner = links.ownerFor(id, size, expires, reader)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        relay.send(PhotoService.key(owner, id, size), KEEP, response);
    }
}
