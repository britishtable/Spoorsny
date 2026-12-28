package za.kaapspoor.server.hikemap;

import java.nio.charset.StandardCharsets;
import java.util.Optional;

/** What a JPEG's or WebP's own header says it is. Only the header is read: the picture is never decoded here. */
record PictureFile(String contentType, int width, int height) {

    /** Empty for a file that is neither, or whose size cannot be read. */
    static Optional<PictureFile> read(byte[] b) {
        try {
            PictureFile file = jpeg(b) ? readJpeg(b) : webp(b) ? readWebp(b) : null;
            return Optional.ofNullable(file).filter(f -> f.width > 0 && f.height > 0);
        } catch (ArrayIndexOutOfBoundsException cutShort) {
            return Optional.empty();
        }
    }

    private static boolean jpeg(byte[] b) {
        return b.length > 3 && at(b, 0) == 0xFF && at(b, 1) == 0xD8 && at(b, 2) == 0xFF;
    }

    private static boolean webp(byte[] b) {
        return b.length > 30 && "RIFF".equals(word(b, 0)) && "WEBP".equals(word(b, 8));
    }

    /** From one marker to the next, until the one that starts the frame and says its size. */
    private static PictureFile readJpeg(byte[] b) {
        int i = 2;
        while (at(b, i) == 0xFF) {
            int marker = at(b, i + 1);
            if (marker == 0xFF) {
                i++;
                continue;
            }
            boolean frame = marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC;
            if (frame) {
                return new PictureFile("image/jpeg", at(b, i + 7) << 8 | at(b, i + 8), at(b, i + 5) << 8 | at(b, i + 6));
            }
            if (marker == 0xD9 || marker == 0xDA) {
                return null;
            }
            i += 2 + (at(b, i + 2) << 8 | at(b, i + 3));
        }
        return null;
    }

    private static PictureFile readWebp(byte[] b) {
        return switch (word(b, 12)) {
            case "VP8X" -> new PictureFile("image/webp", 1 + little(b, 24, 3), 1 + little(b, 27, 3));
            case "VP8 " -> new PictureFile("image/webp", little(b, 26, 2) & 0x3FFF, little(b, 28, 2) & 0x3FFF);
            case "VP8L" -> {
                int bits = little(b, 21, 4);
                yield new PictureFile("image/webp", 1 + (bits & 0x3FFF), 1 + (bits >> 14 & 0x3FFF));
            }
            default -> null;
        };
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
        return new String(b, from, 4, StandardCharsets.ISO_8859_1);
    }
}
