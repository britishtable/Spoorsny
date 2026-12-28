package za.kaapspoor.server.hikemap;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Arrays;
import org.junit.jupiter.api.Test;

/** The size a JPEG's header gives, read as a decoder would come to it or not at all. */
class PictureFileTest {

    private static final byte[] JPEG = MapPictureApiTest.jpeg(960, 720);

    private static byte[] afterStart(int... bytes) {
        byte[] out = new byte[JPEG.length + bytes.length];
        out[0] = JPEG[0];
        out[1] = JPEG[1];
        for (int i = 0; i < bytes.length; i++) {
            out[2 + i] = (byte) bytes[i];
        }
        System.arraycopy(JPEG, 2, out, 2 + bytes.length, JPEG.length - 2);
        return out;
    }

    @Test
    void readsTheSizeInTheHeader() {
        assertThat(PictureFile.read(JPEG)).contains(new PictureFile(960, 720));
        assertThat(PictureFile.read(MapPictureApiTest.jpeg(1280, 1280))).contains(new PictureFile(1280, 1280));
        assertThat(PictureFile.read(MapPictureApiTest.jpeg(1281, 10))).isEmpty();
        assertThat(PictureFile.read(MapPictureApiTest.jpeg(10, 1281))).isEmpty();
        assertThat(PictureFile.read(MapPictureApiTest.jpegOf(1_000_000)).orElseThrow().width()).isEqualTo(960);
    }

    /** FF FF is filling to a decoder. Taken for a marker with a length, it would hide the frame that follows it. */
    @Test
    void refusesFillingBetweenMarkers() {
        assertThat(PictureFile.read(afterStart(0xFF))).isEmpty();
        // What is hidden: the start of a frame of 12,000 by 12,000.
        assertThat(PictureFile.read(afterStart(0xFF, 0xFF, 0x00, 0x15,
                0xFF, 0xC2, 0x00, 0x11, 8, 0x2E, 0xE0, 0x2E, 0xE0, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0))).isEmpty();
    }

    @Test
    void refusesWhatHasNoFrameWhereOneShouldBe() {
        for (int length = 0; length < 150; length++) {
            assertThat(PictureFile.read(Arrays.copyOf(JPEG, length))).as("%d bytes", length).isEmpty();
        }
        assertThat(PictureFile.read(afterStart(0xFF, 0xD9))).isEmpty();
        assertThat(PictureFile.read(afterStart(0xFF, 0xDA, 0, 2))).isEmpty();
        assertThat(PictureFile.read(afterStart(0x00))).isEmpty();
    }

    /** The first bytes of a true lossy WebP of 96 by 72. */
    @Test
    void refusesAWebp() {
        byte[] webp = java.util.HexFormat.of().parseHex(
                "524946462e04000057454250565038202204000030180" + "09d012a600048003f117eaf512c2924");
        assertThat(PictureFile.read(Arrays.copyOf(webp, 1078))).isEmpty();
        assertThat(new String(webp, 8, 8, java.nio.charset.StandardCharsets.ISO_8859_1)).isEqualTo("WEBPVP8 ");
    }
}
