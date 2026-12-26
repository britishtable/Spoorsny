package za.spoorsny.app.track;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;

/**
 * The page's way to the track recorder: start and stop it, read the points it has stored, and
 * ask what on the phone could disturb a recording. The points themselves are written by the
 * service, whether or not the page is awake to hear of them.
 */
@CapacitorPlugin(
        name = "TrackRecorder",
        permissions = {
            @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
            @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
        }
)
public class TrackRecorderPlugin extends Plugin {
    // Static, so they last as long as the app's process does.
    private static boolean loadedBefore;
    private static final Set<String> marked = new HashSet<>();
    /** Whether this page is the first the process has loaded. */
    private boolean firstPage;

    private TrackStore store() {
        return TrackStore.shared(TrackRecorderService.dir(getContext()));
    }

    @Override
    public void load() {
        firstPage = !loadedBefore;
        loadedBefore = true;
        TrackRecorderService.setListener(new TrackRecorderService.Listener() {
            @Override
            public void onPoints(long lastSeq) {
                notifyListeners("points", new JSObject().put("lastSeq", lastSeq));
            }

            @Override
            public void onProblem(String message, boolean ended) {
                notifyListeners("problem", new JSObject().put("message", message).put("ended", ended));
            }

            @Override
            public void onStopped() {
                notifyListeners("stopped", new JSObject());
            }
        });
    }

    @Override
    protected void handleOnResume() {
        TrackRecorderService.setLive(true);
    }

    @Override
    protected void handleOnPause() {
        TrackRecorderService.setLive(false);
    }

    @Override
    protected void handleOnDestroy() {
        TrackRecorderService.setLive(false);
        TrackRecorderService.setListener(null);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationAnswered");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void locationAnswered(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Location is not allowed for Spoorsny", "NOT_AUTHORIZED");
            return;
        }
        begin(call);
    }

    private void begin(PluginCall call) {
        try {
            TrackRecorderService.start(getContext(), call.getDouble("stepM", 15.0));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("The recording could not start: " + e.getMessage(), "NOT_STARTED");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            TrackRecorderService.stop(getContext());
        } catch (RuntimeException ignored) {
            // The service is not running: the recording is already off. Its alerts go all the
            // same, so a recording started later is not armed with them.
            try {
                TrackRecorderService.clearAlerts(getContext());
            } catch (RuntimeException alsoIgnored) {
                // nothing more to be done: Stop still answers
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void setStep(PluginCall call) {
        try {
            TrackRecorderService.setStep(getContext(), call.getDouble("stepM", 15.0));
        } catch (RuntimeException ignored) {
            // Kept in the state all the same; the service reads it when it next starts.
        }
        call.resolve();
    }

    /**
     * The pocket alerts for the hike being walked (see AlertPayload for the shape). The service
     * keeps its own copy, so they carry on with the page asleep and through a restart.
     */
    @PluginMethod
    public void setAlerts(PluginCall call) {
        AlertPayload payload;
        try {
            payload = AlertPayload.parse(call.getData().toString());
        } catch (RuntimeException e) {
            call.reject("The alerts could not be read: " + e.getMessage(), "BAD_ALERTS");
            return;
        }
        try {
            TrackRecorderService.setAlerts(getContext(), payload);
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("The alerts could not be saved: " + e.getMessage(), "NOT_SAVED");
        }
    }

    @PluginMethod
    public void clearAlerts(PluginCall call) {
        TrackRecorderService.clearAlerts(getContext());
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        TrackStore s = store();
        call.resolve(new JSObject()
                .put("recording", new TrackState(getContext()).recording())
                .put("count", s.count())
                .put("lastSeq", s.lastSeq()));
    }

    @PluginMethod
    public void pointsAfter(PluginCall call) {
        long seq = call.getLong("seq", 0L);
        JSArray points = new JSArray();
        for (Point p : store().readAfter(seq)) {
            JSObject o = new JSObject().put("seq", p.seq).put("at", p.timeMs).put("lat", p.lat).put("lon", p.lon).put("accuracy", (double) p.accuracy);
            if (p.altitude != null) o.put("alt", p.altitude);
            points.put(o);
        }
        call.resolve(new JSObject().put("points", points));
    }

    @PluginMethod
    public void clear(PluginCall call) {
        TrackRecorderService.clear(getContext());
        call.resolve();
    }

    /** What on the phone could disturb a recording. */
    @PluginMethod
    public void health(PluginCall call) {
        Context c = getContext();
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        call.resolve(new JSObject()
                .put("notifications", NotificationManagerCompat.from(c).areNotificationsEnabled())
                .put("batteryUnrestricted", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()))
                .put("powerSave", pm != null && pm.isPowerSaveMode())
                .put("location", getPermissionState("location") == PermissionState.GRANTED ? "granted" : "denied"));
    }

    /** The phone's charge, in percent, and whether it is on a charger. */
    @PluginMethod
    public void battery(PluginCall call) {
        BatteryManager bm = (BatteryManager) getContext().getSystemService(Context.BATTERY_SERVICE);
        int level = bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        // A phone that cannot say answers with a number outside the range.
        if (level < 0 || level > 100) {
            call.reject("The battery level could not be read");
            return;
        }
        int plugged;
        try {
            plugged = TrackRecorderService.plugged(getContext());
        } catch (RuntimeException e) {
            plugged = -1; // the phone's own answer, then
        }
        call.resolve(new JSObject().put("level", level).put("charging", TrackLog.onPower(plugged, bm.isCharging())));
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsAnswered");
    }

    @PermissionCallback
    private void notificationsAnswered(PluginCall call) {
        call.resolve();
    }

    /** Opens Spoorsny's page in the phone's settings, where battery use is set. */
    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** Writes when the page reached a point, in ms since it started to load, to the log. */
    @PluginMethod
    public void mark(PluginCall call) {
        String name = call.getString("name");
        Double ms = call.getDouble("ms");
        if (name == null || name.isEmpty() || ms == null) {
            call.reject("A mark needs a name and a time");
            return;
        }
        new TrackLog(TrackRecorderService.dir(getContext())).event("mark", TrackLog.markDetail(name, ms, firstPage && marked.add(name)));
        call.resolve();
    }

    /** Shares the log of the current recording and the one before, as one text file. */
    @PluginMethod
    public void shareLog(PluginCall call) {
        Context c = getContext();
        File[] logs = new TrackLog(TrackRecorderService.dir(c)).files();
        if (logs.length == 0) {
            call.reject("There is no recording log yet", "NO_LOG");
            return;
        }
        File out = new File(c.getCacheDir(), "spoorsny-recording-log.txt");
        try (FileOutputStream stream = new FileOutputStream(out, false)) {
            for (int i = logs.length - 1; i >= 0; i--) {
                stream.write(("== " + logs[i].getName() + "\n").getBytes("UTF-8"));
                try (FileInputStream in = new FileInputStream(logs[i])) {
                    byte[] buffer = new byte[8192];
                    for (int n; (n = in.read(buffer)) > 0; ) stream.write(buffer, 0, n);
                }
            }
        } catch (IOException e) {
            call.reject("The log could not be read: " + e.getMessage());
            return;
        }
        Uri uri = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", out);
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(Intent.createChooser(send, "Share recording log"));
        call.resolve();
    }
}
