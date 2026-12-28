package za.kaapspoor.server.hikemap;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Arrays;
import org.junit.jupiter.api.Test;

/** What the header of each kind of file a browser's canvas makes is read as. */
class PictureFileTest {

    private static byte[] webp(String kind, int... from20) {
        byte[] b = new byte[40];
        System.arraycopy(("RIFF....WEBP" + kind).getBytes(), 0, b, 0, 16);
        for (int i = 0; i < from20.length; i++) {
            b[20 + i] = (byte) from20[i];
        }
        return b;
    }

    @Test
    void readsEachKindOfWebp() {
        PictureFile expected = new PictureFile("image/webp", 960, 720);
        assertThat(PictureFile.read(webp("VP8 ", 0, 0, 0, 0x9D, 0x01, 0x2A, 0xC0, 0x03, 0xD0, 0x02))).contains(expected);
        assertThat(PictureFile.read(webp("VP8X", 0, 0, 0, 0, 0xBF, 0x03, 0, 0xCF, 0x02, 0))).contains(expected);
        int bits = 959 | 719 << 14;
        assertThat(PictureFile.read(webp("VP8L", 0x2F, bits & 0xFF, bits >> 8 & 0xFF, bits >> 16 & 0xFF, bits >> 24 & 0xFF)))
                .contains(expected);
        assertThat(PictureFile.read(webp("ICCP"))).isEmpty();
    }

    @Test
    void readsAJpegAndNothingCutShort() {
        byte[] jpeg = MapPictureApiTest.jpeg(960, 720);
        assertThat(PictureFile.read(jpeg)).contains(new PictureFile("image/jpeg", 960, 720));
        for (int length = 0; length < 20; length++) {
            assertThat(PictureFile.read(Arrays.copyOf(jpeg, length))).isEmpty();
        }
    }
}
