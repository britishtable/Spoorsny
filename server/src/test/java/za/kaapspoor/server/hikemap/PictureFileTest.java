package za.kaapspoor.server.hikemap;

import static org.assertj.core.api.Assertions.assertThat;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.Arrays;
import java.util.Random;
import org.junit.jupiter.api.Test;

/** Only a whole, small JPEG with nothing hung on it is taken, and no file can hold the server up or bring it down. */
class PictureFileTest {

    private static final PictureFile MAP = new PictureFile(960, 720);

    /** A picture whose one scan is there so many times. */
    private static byte[] scans(byte[] jpeg, int times) {
        int start = 2;
        while ((jpeg[start + 1] & 0xFF) != 0xDA) {
            start += 2 + ((jpeg[start + 2] & 0xFF) << 8 | jpeg[start + 3] & 0xFF);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(jpeg, 0, start);
        for (int i = 0; i < times; i++) {
            out.write(jpeg, start, jpeg.length - 2 - start);
        }
        out.write(jpeg, jpeg.length - 2, 2);
        return out.toByteArray();
    }

    @Test
    void takesAWholeJpegAndNothingMoreOrLess() {
        byte[] jpeg = MapPictureApiTest.jpeg(960, 720);
        assertThat(PictureFile.read(jpeg)).contains(MAP);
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
    void refusesAWebp() {
        assertThat(PictureFile.read(Arrays.copyOf("RIFF....WEBPVP8 ".getBytes(), 100))).isEmpty();
    }

    @Test
    void refusesOneTooLargeOrWithTooManyScansBeforeAnythingIsDecoded() {
        assertThat(PictureFile.walk(MapPictureApiTest.jpeg(1280, 1280))).contains(new PictureFile(1280, 1280));
        assertThat(PictureFile.walk(MapPictureApiTest.jpeg(1281, 10))).isEmpty();
        assertThat(PictureFile.walk(MapPictureApiTest.jpeg(10, 1281))).isEmpty();
        byte[] jpeg = MapPictureApiTest.jpeg(960, 720);
        assertThat(PictureFile.walk(scans(jpeg, 20))).contains(MAP);
        assertThat(PictureFile.walk(scans(jpeg, 21))).isEmpty();
    }

    @Test
    void theSlowestItTakesIsStillQuick() {
        Random random = new Random(1);
        BufferedImage noise = new BufferedImage(1280, 1280, BufferedImage.TYPE_INT_RGB);
        for (int i = 0; i < 1280 * 1280; i++) {
            noise.setRGB(i % 1280, i / 1280, random.nextInt());
        }
        byte[] progressive = MapPictureApiTest.encoded(noise, 0.7f, true);
        long started = System.nanoTime();
        assertThat(PictureFile.read(progressive)).contains(new PictureFile(1280, 1280));
        long tookMs = (System.nanoTime() - started) / 1_000_000;
        assertThat(tookMs).as("%d ms", tookMs).isLessThan(5000);
    }

    @Test
    void aDecoderThatRunsOutOfMemoryCostsOnlyThatPicture() {
        assertThat(PictureFile.alone(() -> {
            throw new OutOfMemoryError("test");
        })).isFalse();
        assertThat(PictureFile.ONE_AT_A_TIME.availablePermits()).isEqualTo(1);
        assertThat(PictureFile.read(MapPictureApiTest.jpeg(960, 720))).contains(MAP);
    }
}
