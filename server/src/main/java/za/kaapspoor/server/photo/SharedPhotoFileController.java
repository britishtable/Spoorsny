package za.kaapspoor.server.photo;

import io.swagger.v3.oas.annotations.Hidden;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.media.MediaStore;
import za.kaapspoor.server.media.MediaStore.StoredFile;

/**
 * Hands on the file behind a {@link PhotoLinks} link with none of storage's own headers. The link is the
 * permission, so there is no sign-in (an {@code <img>} sends none), and it is not in the API contract: a
 * client only ever follows a link it was given.
 */
@Hidden
@RestController
class SharedPhotoFileController {

    /** The files pass through in small pieces, but each holds a thread: enough must be left for everyone else. */
    static final int AT_ONCE = 16;
    private static final long WAIT_SECONDS = 10;

    private final PhotoLinks links;
    private final MediaStore media;
    private final JdbcTemplate jdbc;
    private final Semaphore room = new Semaphore(AT_ONCE, true);

    SharedPhotoFileController(PhotoLinks links, MediaStore media, JdbcTemplate jdbc) {
        this.links = links;
        this.media = media;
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
        if (!room.tryAcquire(WAIT_SECONDS, TimeUnit.SECONDS)) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            Optional<StoredFile> found = media.open(PhotoService.key(owner.get(0), id, size));
            if (found.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            }
            try (InputStream body = found.get().body()) {
                response.setContentType(PhotoService.CONTENT_TYPE);
                response.setContentLengthLong(found.get().bytes());
                response.setHeader(HttpHeaders.CACHE_CONTROL, "private, max-age=3600");
                OutputStream out = response.getOutputStream();
                body.transferTo(out);
                out.flush();
            } catch (IOException gone) {
                // The viewer left, or storage stopped half-way: the length says the file is incomplete.
            }
        } finally {
            room.release();
        }
    }
}
