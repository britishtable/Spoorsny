package za.kaapspoor.server.account;

import io.swagger.v3.oas.annotations.Hidden;
import jakarta.servlet.http.HttpServletResponse;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.media.FileRelay;

/** The file behind a {@link PictureLinks} link. No sign-in and not in the API contract, as for photos. */
@Hidden
@RestController
class PictureFileController {

    private final PictureLinks links;
    private final FileRelay relay;

    PictureFileController(PictureLinks links, FileRelay relay) {
        this.links = links;
        this.relay = relay;
    }

    @GetMapping("/api/v1/pictures/{id}")
    void file(@PathVariable UUID id, @RequestParam long expires, @RequestParam String reader,
            @RequestParam String signature, HttpServletResponse response) throws InterruptedException {
        UUID owner = links.ownerFor(id, expires, reader, signature)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        // Kept no longer than its link stays the same: after a block, the reader's own browser soon asks again.
        relay.send(AvatarService.key(owner, id), PictureLinks.SAME_FOR, response);
    }
}
