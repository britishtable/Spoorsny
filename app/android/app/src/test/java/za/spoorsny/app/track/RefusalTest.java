package za.spoorsny.app.track;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class RefusalTest {
    /** The hiker tapped Record and nothing records: it is over, and they are told to try again. */
    @Test
    public void endsARecordingTheAppAskedFor() {
        Refusal r = Refusal.of(true);
        assertTrue(r.ended);
        assertEquals("The track couldn't start recording. Try again.", r.message);
    }

    /** Android restarted the service with the app out of view: the recording waits for the app to be opened. */
    @Test
    public void leavesARecordingAndroidRestartedToBeCarriedOn() {
        Refusal r = Refusal.of(false);
        assertFalse(r.ended);
        assertEquals("Recording was interrupted by the phone. It carries on now the app is open again.", r.message);
    }
}
