package za.kaapspoor.server.hikemap;

import java.util.Optional;

/**
 * The size a JPEG's own header gives, for a list to leave the right space. It is a hint: nothing else in the file is
 * looked at, and the server never decodes it, so nobody may set memory aside by it or take it that the rest is a
 * picture. Photos are taken on the same trust.
 */
record PictureFile(int width, int height) {

    static final String CONTENT_TYPE = "image/jpeg";
    /** The app draws 960 x 720. */
    static final int MAX_SIDE = 1280;

    /** Empty for anything that does not start as a JPEG no larger than {@link #MAX_SIDE} either way. */
    static Optional<PictureFile> read(byte[] b) {
        try {
            return jpeg(b) ? Optional.ofNullable(firstFrame(b)) : Optional.empty();
        } catch (ArrayIndexOutOfBoundsException cutShort) {
            return Optional.empty();
        }
    }

    private static boolean jpeg(byte[] b) {
        return b.length > 3 && at(b, 0) == 0xFF && at(b, 1) == 0xD8 && at(b, 2) == 0xFF;
    }

    /**
     * From marker to marker as far as the first frame header, and no further. FF FF is refused: a decoder skips it as
     * filling, and read as a marker with a length it would step over the frame that a decoder finds.
     */
    private static PictureFile firstFrame(byte[] b) {
        int i = 2;
        while (at(b, i) == 0xFF) {
            int marker = at(b, i + 1);
            // Filling, a marker without a length, or the picture's data or end before any frame.
            if (marker == 0xFF || marker < 0xC0 || marker >= 0xD0 && marker <= 0xDA) {
                return null;
            }
            if (marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC) {
                PictureFile frame = new PictureFile(at(b, i + 7) << 8 | at(b, i + 8), at(b, i + 5) << 8 | at(b, i + 6));
                return frame.width >= 1 && frame.height >= 1 && frame.width <= MAX_SIDE && frame.height <= MAX_SIDE
                        ? frame : null;
            }
            int length = at(b, i + 2) << 8 | at(b, i + 3);
            if (length < 2) {
                return null;
            }
            i += 2 + length;
        }
        return null;
    }

    private static int at(byte[] b, int i) {
        return b[i] & 0xFF;
    }
}
