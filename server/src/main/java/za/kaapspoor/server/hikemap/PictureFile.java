package za.kaapspoor.server.hikemap;

import com.twelvemonkeys.imageio.plugins.webp.WebPImageReaderSpi;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.MemoryCacheImageInputStream;

/**
 * What a JPEG or WebP is, once it is seen to be one whole picture and nothing else. The file is walked from its first
 * byte to its last: there is nothing after its end, no part of a kind a still picture does not have, and little beside
 * the picture itself. Then it is decoded, without a warning, to an image of the size its header says. What the picture
 * shows is not looked at. A lossless WebP is refused: the app makes none, and the decoder here does not notice when
 * the picture in one is missing.
 */
record PictureFile(String contentType, int width, int height) {

    /** Twice the 960 x 720 the app draws, and no more than a small machine can open. */
    static final int MAX_SIDE = 2000;
    /** Colour profile, tables, Exif, comments: everything that is not the picture, together. */
    private static final int MAX_BESIDE = 64 * 1024;

    /** Empty for anything else. */
    static Optional<PictureFile> read(byte[] b) {
        PictureFile file;
        try {
            file = jpeg(b) ? readJpeg(b) : webp(b) ? readWebp(b) : null;
        } catch (ArrayIndexOutOfBoundsException cutShort) {
            return Optional.empty();
        }
        return Optional.ofNullable(file)
                .filter(f -> f.width > 0 && f.height > 0 && f.width <= MAX_SIDE && f.height <= MAX_SIDE)
                .filter(f -> f.opens(b));
    }

    /** One at a time: an open picture takes megabytes, and the machine has few. */
    private boolean opens(byte[] b) {
        synchronized (PictureFile.class) {
            ImageReader reader = null;
            try (MemoryCacheImageInputStream in = new MemoryCacheImageInputStream(new ByteArrayInputStream(b))) {
                reader = contentType.equals("image/webp") ? new WebPImageReaderSpi().createReaderInstance(null)
                        : ImageIO.getImageReadersByFormatName("jpeg").next();
                AtomicBoolean whole = new AtomicBoolean(true);
                reader.addIIOReadWarningListener((source, warning) -> whole.set(false));
                reader.setInput(in, true, true);
                if (reader.getWidth(0) != width || reader.getHeight(0) != height) {
                    return false;
                }
                BufferedImage image = reader.read(0);
                return whole.get() && image.getWidth() == width && image.getHeight() == height;
            } catch (IOException | RuntimeException notAPicture) {
                return false;
            } finally {
                if (reader != null) {
                    reader.dispose();
                }
            }
        }
    }

    private static boolean jpeg(byte[] b) {
        return b.length > 3 && at(b, 0) == 0xFF && at(b, 1) == 0xD8 && at(b, 2) == 0xFF;
    }

    private static boolean webp(byte[] b) {
        return b.length > 30 && "RIFF".equals(word(b, 0)) && "WEBP".equals(word(b, 8)) && little(b, 4, 4) == b.length - 8;
    }

    /** From marker to marker, through each scan, to an end marker that is the file's last two bytes. */
    private static PictureFile readJpeg(byte[] b) {
        PictureFile frame = null;
        int beside = 0;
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
                frame = new PictureFile("image/jpeg", at(b, i + 7) << 8 | at(b, i + 8), at(b, i + 5) << 8 | at(b, i + 6));
            }
            i += 2 + length;
            if (marker == 0xDA) {
                // The scan itself: on to the next marker, past a stuffed FF 00 and the restart markers.
                while (at(b, i) != 0xFF || at(b, i + 1) == 0 || at(b, i + 1) >= 0xD0 && at(b, i + 1) <= 0xD7) {
                    i++;
                }
            }
        }
        return null;
    }

    /** From chunk to chunk to the end of the file: one picture, and the canvas, if one is given, of the same size. */
    private static PictureFile readWebp(byte[] b) {
        PictureFile canvas = null;
        PictureFile picture = null;
        int beside = 0;
        int i = 12;
        while (i < b.length) {
            int length = little(b, i + 4, 4);
            int data = i + 8;
            if (length < 0 || length > b.length - data) {
                return null;
            }
            PictureFile found = null;
            switch (word(b, i)) {
                case "VP8X" -> {
                    if (canvas != null || i != 12) {
                        return null;
                    }
                    canvas = new PictureFile("image/webp", 1 + little(b, data + 4, 3), 1 + little(b, data + 7, 3));
                    beside += length;
                }
                case "VP8 " -> {
                    // A key frame, its start code, and room for the first of its two parts and some of the second.
                    int tag = little(b, data, 3);
                    if (length < 10 || (tag & 1) != 0 || little(b, data + 3, 3) != 0x2A019D || 10 + (tag >> 5) >= length) {
                        return null;
                    }
                    found = new PictureFile("image/webp", little(b, data + 6, 2) & 0x3FFF, little(b, data + 8, 2) & 0x3FFF);
                }
                case "ALPH", "ICCP", "EXIF", "XMP " -> beside += length;
                default -> {
                    return null;
                }
            }
            if (found != null && picture != null || beside > MAX_BESIDE) {
                return null;
            }
            picture = found != null ? found : picture;
            i = data + length + (length & 1);
        }
        return i == b.length && (canvas == null || canvas.equals(picture)) ? picture : null;
    }

    private static int little(byte[] b, int from, int bytes) {
        int n = 0;
        for (int i = bytes - 1; i >= 0; i--) {
            n = n << 8 | at(b, from + i);
        }
        return n;
    }

    private static int at(byte[] b, int i) {
        return b[i] & 0xFF;
    }

    private static String word(byte[] b, int from) {
        return from + 4 > b.length ? "" : new String(b, from, 4, StandardCharsets.ISO_8859_1);
    }
}
