package za.spoorsny.app.track;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * What the recorder saw, one line per event: when it started, resumed and stopped, each batch
 * of fixes and how late it came, and the phone's power state. Kept for the current recording
 * and the one before, so a track with gaps can be explained. Never throws: a log that cannot
 * be written must not stop a recording.
 */
public final class TrackLog {
    private final File current;
    private final File previous;
    private final SimpleDateFormat time = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);

    public TrackLog(File dir) {
        if (!dir.isDirectory()) dir.mkdirs();
        current = new File(dir, "log.txt");
        previous = new File(dir, "log.prev.txt");
        time.setTimeZone(TimeZone.getTimeZone("UTC"));
    }

    /** The detail of a "battery" line. Its form is read back by the measuring script. */
    public static String batteryDetail(int pct, boolean charging, boolean screenOn) {
        String level = pct >= 0 && pct <= 100 ? String.valueOf(pct) : "unknown";
        return "level=" + level + " charging=" + charging + " screen=" + (screenOn ? "on" : "off");
    }

    /**
     * Whether the phone is on power. A full phone on a power bank (or a charger) is plugged in but
     * says it is not charging, so the plug counts too. A weak power bank that cannot keep up still
     * counts as power: that drain is left out of the battery measurement.
     *
     * @param plugged BatteryManager.EXTRA_PLUGGED from the battery broadcast: 0 on battery, -1 when
     *                there was no broadcast to read
     * @param isCharging BatteryManager.isCharging()
     */
    public static boolean onPower(int plugged, boolean isCharging) {
        return plugged > 0 || isCharging;
    }

    /**
     * The detail of a "mark" line: when the page reached a point, in ms since it started to load,
     * and whether that was the first time in the app's process (a cold open).
     */
    public static String markDetail(String name, double ms, boolean firstInProcess) {
        return name + " " + Math.round(ms) + " process=" + (firstInProcess ? "first" : "again");
    }

    /** The detail of an "alert" line: a pocket alert the planner raised, "close" or "off", and its words. */
    public static String alertDetail(String kind, String text) {
        return "kind=" + kind + " " + text;
    }

    public synchronized void event(String kind, String detail) {
        String line = time.format(new Date()) + " " + kind + (detail == null || detail.isEmpty() ? "" : " " + detail) + "\n";
        try (FileOutputStream out = new FileOutputStream(current, true)) {
            out.write(line.getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            // nothing to do: the recording matters more than its log
        }
    }

    /** A new recording begins: its log starts empty, and the last one's is kept beside it. */
    public synchronized void rotate() {
        if (!current.exists()) return;
        if (previous.exists()) previous.delete();
        current.renameTo(previous);
    }

    public synchronized File[] files() {
        List<File> out = new ArrayList<>();
        if (current.isFile()) out.add(current);
        if (previous.isFile()) out.add(previous);
        return out.toArray(new File[0]);
    }
}
