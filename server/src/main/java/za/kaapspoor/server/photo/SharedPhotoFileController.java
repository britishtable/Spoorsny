package za.kaapspoor.server.photo;

import io.swagger.v3.oas.annotations.Hidden;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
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

    private final PhotoLinks links;
    private final FileRelay relay;
    private final JdbcTemplate jdbc;

    SharedPhotoFileController(PhotoLinks links, FileRelay relay, JdbcTemplate jdbc) {
        this.links = links;
        this.relay = relay;
        this.jdbc = jdbc;
    }

    @GetMapping("/api/v1/photos/{id}/shared/{size:full|thumb}")
    void file(@PathVariable UUID id, @PathVariable String size, @RequestParam long expires,
            @RequestParam String signature, HttpServletResponse response) throws InterruptedException {
        if (!links.valid(id, size, expires, signature)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        List<UUID> owner = jdbc.queryForList(
                "select user_id from photo where id = ? and deleted_at is null", UUID.class, id);
        if (owner.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        relay.send(PhotoService.key(owner.get(0), id, size), Duration.ofHours(1), response);
    }
}
