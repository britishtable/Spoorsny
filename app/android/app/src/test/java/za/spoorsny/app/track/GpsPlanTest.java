package za.spoorsny.app.track;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Battery saver must ask the GPS for fewer fixes, not only keep fewer of them. */
public class GpsPlanTest {
    @Test
    public void normalStepAsksForAFixEveryTwoSeconds() {
        GpsPlan p = GpsPlan.forStep(15);
        assertFalse(p.saver);
        assertEquals(2000, p.intervalMs);
        assertEquals(1000, p.minIntervalMs);
        assertEquals(0f, p.minDistanceM, 0f);
        assertEquals(20000, p.maxDelayMs);
    }

    @Test
    public void saverStepAsksForAFixEveryTenSecondsAndOnlyAfterHalfAStep() {
        GpsPlan p = GpsPlan.forStep(40);
        assertTrue(p.saver);
        assertEquals(10000, p.intervalMs);
        assertEquals(5000, p.minIntervalMs);
        assertEquals(20f, p.minDistanceM, 0f);
        // Out of view the phone may hold fixes a minute and wake once for the batch.
        assertEquals(60000, p.maxDelayMs);
    }

    @Test
    public void saverKeepsHighAccuracySoTheTrackStillPassesTheFilter() {
        // Balanced (network) accuracy is 100 m+ in the mountains, worse than the filter takes.
        assertTrue(GpsPlan.forStep(40).highAccuracy);
        assertTrue(GpsPlan.forStep(15).highAccuracy);
    }

    @Test
    public void anyStepFromThirtyMetresIsSaver() {
        assertFalse(GpsPlan.forStep(29.9).saver);
        assertTrue(GpsPlan.forStep(30).saver);
    }
}
