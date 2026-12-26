package za.spoorsny.app.track;

/**
 * What the phone says once the recording is paused, and whether to say it. The recording's own
 * notification goes with its service; without another, a hiker who paused from the lock screen would
 * have nothing telling them the walk is not being recorded.
 *
 * It has no Resume of its own. Android would allow one: a location service may be started from the
 * background by a tap on a notification. But the break in the line, and the pocket alerts, are the
 * page's to put back, and the page may be gone: resumed without it, the track would run straight across
 * the pause and the alerts would stay off.
 */
final class PausedNotice {
    static final String TEXT = "Open Spoorsny to carry on";

    /** The track was saved or cleared since it was last recording: there is nothing to carry on. */
    private boolean over;

    static String title(boolean alerts) {
        return alerts ? "Recording and pocket alerts paused" : "Recording paused";
    }

    synchronized void started() {
        over = false;
    }

    synchronized void cleared(boolean recording) {
        if (!recording) over = true;
    }

    /** Whether to show it, now that the recording has stopped with this many points: with none there is nothing to carry on. */
    synchronized boolean paused(int points) {
        return !over && points > 0;
    }
}
