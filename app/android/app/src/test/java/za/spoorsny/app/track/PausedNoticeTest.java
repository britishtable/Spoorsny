package za.spoorsny.app.track;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PausedNoticeTest {
    @Test
    public void saysWhatIsPaused() {
        assertEquals("Recording paused", PausedNotice.title(false));
        assertEquals("Recording and pocket alerts paused", PausedNotice.title(true));
        assertEquals("Open Spoorsny to carry on", PausedNotice.TEXT);
    }

    @Test
    public void isShownAfterAPause() {
        PausedNotice n = new PausedNotice();
        n.started();
        assertTrue(n.paused());
    }

    /** Saving, discarding and ending a hike stop the recorder and empty it before the service has heard the stop. */
    @Test
    public void isNotShownForATrackSavedOrClearedAsItStops() {
        PausedNotice n = new PausedNotice();
        n.started();
        n.cleared(false);
        assertFalse(n.paused());
        n.started();
        assertTrue(n.paused());
    }

    @Test
    public void isStillShownAfterClearingATrackThatWentOnRecording() {
        PausedNotice n = new PausedNotice();
        n.started();
        n.cleared(true);
        assertTrue(n.paused());
    }
}
