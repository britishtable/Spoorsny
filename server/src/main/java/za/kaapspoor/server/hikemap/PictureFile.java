package za.kaapspoor.server.hikemap;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/**
 * How large a JPEG is, once it is seen to be one whole picture and nothing else. The file is walked from its first byte
 * to its last: there is nothing after its end, and little beside the picture itself. Then it is decoded, without a
 * warning, to an image of the size its header says. What the picture shows is not looked at.
 *
 * <p>The server has 512 MB. Nothing is decoded before the walk has seen that it is small, plain and in few scans, and
 * one is decoded at a time: at most 1,280 x 1,280 at three bytes a pixel (5 MB), and twice that outside the heap where
 * the decoder gathers the scans of a progressive one (10 MB).
 */
record PictureFile(int width, int height) {

    static final String CONTENT_TYPE = "image/jpeg";
    /** The app draws 960 x 720. */
    static final int MAX_SIDE = 1280;
    /** A browser's progressive JPEG has about ten. Each is another pass over the whole picture, however few its bytes. */
    static final int MAX_SCANS = 20;
    /** Colour profile, tables, Exif, comments: everything that is not the picture, together. */
    private static final int MAX_BESIDE = 64 * 1024;

    private static final Logger log = LoggerFactory.getLogger(PictureFile.class);
    private static final long WAIT_SECONDS = 3;
    static final Semaphore ONE_AT_A_TIME = new Semaphore(1, true);

    /** Someone else's picture is being looked at: 503, with when to try again. Nothing waits here for long. */
    static final class Busy extends ResponseStatusException {
        Busy() {
            super(HttpStatus.SERVICE_UNAVAILABLE, "The server is busy. Try again in a moment.");
        }

        @Override
        public HttpHeaders getHeaders() {
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.RETRY_AFTER, "30");
            return headers;
        }
    }

    /** Empty for anything but a whole JPEG no larger than {@link #MAX_SIDE} either way. */
    static Optional<PictureFile> read(byte[] b) {
        return walk(b).filter(file -> alone(() -> file.opens(b)));
    }

    /** What the header says, for a file whose every part is in its place. Decodes nothing. */
    static Optional<PictureFile> walk(byte[] b) {
        try {
            return jpeg(b) ? Optional.ofNullable(readJpeg(b)) : Optional.empty();
        } catch (ArrayIndexOutOfBoundsException cutShort) {
            return Optional.empty();
        }
    }

    /**
     * Runs the decoder when no other is running. Whatever it throws means the file is not taken, running out of memory
     * too: that is one picture's fault, and must not be the end of the request's thread or the server.
     */
    static boolean alone(Callable<Boolean> decoder) {
        try {
            if (!ONE_AT_A_TIME.tryAcquire(WAIT_SECONDS, TimeUnit.SECONDS)) {
                throw new Busy();
            }
        } catch (InterruptedException stopping) {
            Thread.currentThread().interrupt();
            throw new Busy();
        }
        try {
            return decoder.call();
        } catch (IOException | RuntimeException notAPicture) {
            return false;
        } catch (Throwable worse) {
            log.warn("A map picture could not be decoded", worse);
            return false;
        } finally {
            ONE_AT_A_TIME.release();
        }
    }

    private boolean opens(byte[] b) throws IOException {
        ImageReader reader = ImageIO.getImageReadersByFormatName("jpeg").next();
        try (MemoryCacheImageInputStream in = new MemoryCacheImageInputStream(new ByteArrayInputStream(b))) {
            AtomicBoolean whole = new AtomicBoolean(true);
            reader.addIIOReadWarningListener((source, warning) -> whole.set(false));
            reader.setInput(in, true, true);
            BufferedImage image = reader.read(0);
            return whole.get() && image.getWidth() == width && image.getHeight() == height;
        } finally {
            reader.dispose();
        }
    }

    private static boolean jpeg(byte[] b) {
        return b.length > 3 && at(b, 0) == 0xFF && at(b, 1) == 0xD8 && at(b, 2) == 0xFF;
    }

    /** From marker to marker, through each scan, to an end marker that is the file's last two bytes. */
    private static PictureFile readJpeg(byte[] b) {
        PictureFile frame = null;
        int beside = 0;
        int scans = 0;
        int i = 2;
        while (at(b, i) == 0xFF) {
            int marker = at(b, i + 1);
            if (marker == 0xD9) {
                return i + 2 == b.length ? frame : null;
            }
            if (marker < 0xC0 || marker >= 0xD0 && marker <= 0xD8) {
                return null;
            }
            int length = at(b, i + 2) << 8 | at(b, i + 3);
            beside += length;
            if (length < 2 || beside > MAX_BESIDE) {
                return null;
            }
            if (marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC) {
                if (frame != null) {
                    return null;
                }
                frame = new PictureFile(at(b, i + 7) << 8 | at(b, i + 8), at(b, i + 5) << 8 | at(b, i + 6));
                int parts = at(b, i + 9);
                if (at(b, i + 4) != 8 || parts != 1 && parts != 3 || frame.width < 1 || frame.height < 1
                        || frame.width > MAX_SIDE || frame.height > MAX_SIDE) {
                    return null;
                }
            }
            i += 2 + length;
            if (marker == 0xDA) {
                if (++scans > MAX_SCANS) {
                    return null;
                }
                // The scan itself: on to the next marker, past a stuffed FF 00 and the restart markers.
                while (at(b, i) != 0xFF || at(b, i + 1) == 0 || at(b, i + 1) >= 0xD0 && at(b, i + 1) <= 0xD7) {
                    i++;
                }
            }
        }
        return null;
    }

    private static int at(byte[] b, int i) {
        return b[i] & 0xFF;
    }
}
