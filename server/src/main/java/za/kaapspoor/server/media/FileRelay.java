package za.kaapspoor.server.media;

import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.time.Duration;
import java.util.Optional;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.media.MediaStore.StoredFile;

/** Hands on a stored picture with none of storage's own headers, which say when it was uploaded. */
@Component
public class FileRelay {

    /** The files pass through in small pieces, but each holds a thread: enough must be left for everyone else. */
    static final int AT_ONCE = 16;
    private static final long WAIT_SECONDS = 10;

    private final MediaStore media;
    private final Semaphore room = new Semaphore(AT_ONCE, true);

    FileRelay(MediaStore media) {
        this.media = media;
    }

    /** A stored JPEG: 404 when there is no such file. The caller has established that whoever asks may have it. */
    public void send(String key, Duration keep, HttpServletResponse response) throws InterruptedException {
        send(key, "private, max-age=" + keep.toSeconds(), response);
    }

    /**
     * The same for a picture no browser may keep, not even to show it to the same person again. Nor may one take it for
     * anything but a picture, whatever its owner sent.
     */
    public void sendUnkept(String key, HttpServletResponse response) throws InterruptedException {
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader(HttpHeaders.CONTENT_DISPOSITION, "inline");
        send(key, "no-store", response);
    }

    /** The 404 for a file that storage does not have, though something here points at it. */
    public static final class FileLost extends ResponseStatusException {
        FileLost() {
            super(HttpStatus.NOT_FOUND);
        }
    }

    private void send(String key, String cacheControl, HttpServletResponse response) throws InterruptedException {
        if (!room.tryAcquire(WAIT_SECONDS, TimeUnit.SECONDS)) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            Optional<StoredFile> found = media.open(key);
            if (found.isEmpty()) {
                throw new FileLost();
            }
            try (InputStream body = found.get().body()) {
                response.setContentType("image/jpeg");
                response.setContentLengthLong(found.get().bytes());
                response.setHeader(HttpHeaders.CACHE_CONTROL, cacheControl);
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
