package za.spoorsny.app.track;

/**
 * How often the recorder asks the GPS for a fix, read from the breadcrumb step the page sends:
 * 15 m normally, 40 m with battery saver (src/lib/map/power.ts). With saver on the GPS is asked
 * for a fix every 10 s instead of 2 s, only once the walker has moved half a step, and out of
 * view the fixes may wait a minute for one wake-up, so saver saves battery and not only storage.
 *
 * Accuracy stays high either way: a balanced (network) fix is 100 m or worse in the mountains,
 * which the track filter would throw away, so the saving comes from the rate.
 */
public final class GpsPlan {
    /** A step from this far is battery saver's. */
    static final double SAVER_FROM_M = 30;

    public final boolean saver;
    public final long intervalMs;
    public final long minIntervalMs;
    public final float minDistanceM;
    /** How long fixes may be held for one batched delivery while the app is out of view. */
    public final long maxDelayMs;
    public final boolean highAccuracy = true;

    private GpsPlan(boolean saver, long intervalMs, long minIntervalMs, float minDistanceM, long maxDelayMs) {
        this.saver = saver;
        this.intervalMs = intervalMs;
        this.minIntervalMs = minIntervalMs;
        this.minDistanceM = minDistanceM;
        this.maxDelayMs = maxDelayMs;
    }

    public static GpsPlan forStep(double stepM) {
        if (stepM >= SAVER_FROM_M) return new GpsPlan(true, 10000, 5000, (float) (stepM / 2), 60000);
        return new GpsPlan(false, 2000, 1000, 0f, 20000);
    }

    @Override
    public String toString() {
        return "intervalMs=" + intervalMs + " minDistanceM=" + minDistanceM + " maxDelayMs=" + maxDelayMs + " saver=" + saver;
    }
}
