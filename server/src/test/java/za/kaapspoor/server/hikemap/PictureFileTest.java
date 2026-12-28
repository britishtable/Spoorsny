package za.kaapspoor.server.hikemap;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.util.Arrays;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

/** Only a whole picture with nothing hung on it is taken: what a browser's canvas makes, and little else. */
class PictureFileTest {

    private static byte[] file(String name) throws IOException {
        return new ClassPathResource("pictures/" + name).getContentAsByteArray();
    }

    /** The bytes with another WebP chunk in front of or behind what is there, and a length that says so. */
    private static byte[] with(byte[] webp, String kind, byte[] body, boolean first) {
        int padded = body.length + (body.length & 1);
        byte[] chunk = new byte[8 + padded];
        System.arraycopy(kind.getBytes(), 0, chunk, 0, 4);
        little(chunk, 4, body.length, 4);
        System.arraycopy(body, 0, chunk, 8, body.length);
        byte[] out = new byte[webp.length + chunk.length];
        int at = first ? 12 : webp.length;
        System.arraycopy(webp, 0, out, 0, at);
        System.arraycopy(chunk, 0, out, at, chunk.length);
        System.arraycopy(webp, at, out, at + chunk.length, webp.length - at);
        little(out, 4, out.length - 8, 4);
        return out;
    }

    private static void little(byte[] b, int at, int value, int bytes) {
        for (int i = 0; i < bytes; i++) {
            b[at + i] = (byte) (value >> 8 * i);
        }
    }

    private static byte[] canvas(int width, int height) {
        byte[] b = new byte[10];
        little(b, 4, width - 1, 3);
        little(b, 7, height - 1, 3);
        return b;
    }

    @Test
    void takesALossyWebp() throws IOException {
        PictureFile expected = new PictureFile("image/webp", 96, 72);
        assertThat(PictureFile.read(file("lossy.webp"))).contains(expected);
        assertThat(PictureFile.read(file("lossless.webp"))).isEmpty();
        assertThat(PictureFile.read(with(file("lossy.webp"), "VP8X", canvas(96, 72), true))).contains(expected);
    }

    @Test
    void refusesAWebpThatIsNotWhatItSays() throws IOException {
        byte[] lossy = file("lossy.webp");
        assertThat(PictureFile.read(with(lossy, "VP8X", canvas(960, 720), true))).isEmpty();
        assertThat(PictureFile.read(with(lossy, "JUNK", new byte[10], false))).isEmpty();
        assertThat(PictureFile.read(with(with(lossy, "VP8X", canvas(96, 72), true), "EXIF", new byte[70_000], false))).isEmpty();
        assertThat(PictureFile.read(Arrays.copyOf(lossy, lossy.length + 2))).isEmpty();
        assertThat(PictureFile.read(Arrays.copyOf(lossy, lossy.length - 2))).isEmpty();
        // A header and no picture.
        byte[] hollow = Arrays.copyOf(lossy, 60);
        little(hollow, 4, 52, 4);
        little(hollow, 16, 40, 4);
        assertThat(PictureFile.read(hollow)).isEmpty();
    }

    @Test
    void takesAWholeJpegAndNothingMoreOrLess() {
        byte[] jpeg = MapPictureApiTest.jpeg(960, 720);
        assertThat(PictureFile.read(jpeg)).contains(new PictureFile("image/jpeg", 960, 720));
        for (int length = 0; length < jpeg.length; length += length < 700 ? 1 : 97) {
            assertThat(PictureFile.read(Arrays.copyOf(jpeg, length))).as("%d bytes", length).isEmpty();
        }
        assertThat(PictureFile.read(Arrays.copyOf(jpeg, jpeg.length + 1))).isEmpty();
        // Its own end, and then a second one after something else.
        byte[] tail = Arrays.copyOf(jpeg, jpeg.length + 100);
        tail[tail.length - 2] = (byte) 0xFF;
        tail[tail.length - 1] = (byte) 0xD9;
        assertThat(PictureFile.read(tail)).isEmpty();
        // The picture cut short, and its end put back.
        byte[] cut = Arrays.copyOf(jpeg, jpeg.length - 1000);
        cut[cut.length - 2] = (byte) 0xFF;
        cut[cut.length - 1] = (byte) 0xD9;
        assertThat(PictureFile.read(cut)).isEmpty();
    }

    @Test
    void refusesOneTooLargeToOpen() {
        assertThat(PictureFile.read(MapPictureApiTest.jpeg(2001, 10))).isEmpty();
        assertThat(PictureFile.read(MapPictureApiTest.jpeg(10, 2001))).isEmpty();
    }
}
