package za.spoorsny.app.track;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationAvailability;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import za.spoorsny.app.MainActivity;
import za.spoorsny.app.R;

/**
 * Records the track. A foreground service, so Android keeps it running with the screen off,
 * that judges every fix it is given and writes each new point to the phone's storage itself.
 * Nothing here waits on the app's page: the page reads the stored points when it is awake.
 *
 * Android delivers fixes late and several at a time with the screen off. Every fix of a batch
 * is judged, in time order, so the walk between two batches is not lost.
 *
 * While a hike is being walked it also raises the pocket alerts (a landmark close ahead, leaving
 * the route) from every fix, on their own channel. The page sets them with setAlerts; the service
 * keeps its own copy in a file beside the track, so it never needs the page to be awake.
 */
public class TrackRecorderService extends Service {
    public interface Listener {
        /** New points are stored, up to this number. */
        void onPoints(long lastSeq);

        /** @param ended it is why the recording ended; otherwise the recording goes on */
        void onProblem(String message, boolean ended);

        /** The recording ended, from the app or from the notification's Pause. */
        void onStopped();
    }

    static final String ACTION_START = "za.spoorsny.app.track.START";
    static final String ACTION_STOP = "za.spoorsny.app.track.STOP";
    static final String ACTION_STEP = "za.spoorsny.app.track.STEP";
    static final String EXTRA_STEP = "stepM";
    private static final String CHANNEL = "track";
    private static final int NOTIFICATION_ID = 7310;
    private static final String ALERT_CHANNEL = "alerts";
    /** One id, so each alert replaces the last. */
    private static final int ALERT_ID = 7311;
    private static final int PAUSED_ID = 7312;
    private static final long[] SHORT_SHORT = {0, 150, 120, 150};
    private static final long ALERT_TIMEOUT_MS = 5 * 60 * 1000;
    /**
     * Guards the alerts, in memory and on file: the page sets them on the plugin's thread, and
     * fixes feed them on the recorder's. Also held while `running` is set and cleared, so a
     * setAlerts either reaches the running service or is in the file it reads as it starts.
     */
    private static final Object ALERTS = new Object();
    // How often the GPS is asked for a fix follows the step: see GpsPlan.
    private static final long BATTERY_EVERY_MS = 15 * 60 * 1000;

    /** Also held while its notification is shown or taken down, so that neither overtakes the other. */
    private static final PausedNotice PAUSED = new PausedNotice();

    private static volatile Listener listener;
    private static volatile TrackRecorderService running;
    /** Whether the app is in view. */
    private static volatile boolean live;

    public static void setLive(boolean inView) {
        live = inView;
        TrackRecorderService s = running;
        if (s != null && s.watching) s.request();
    }

    public static void setListener(Listener l) {
        listener = l;
    }

    public static File dir(Context context) {
        return new File(context.getApplicationContext().getFilesDir(), "track");
    }

    public static void start(Context context, double stepM) {
        Intent i = new Intent(context, TrackRecorderService.class).setAction(ACTION_START).putExtra(EXTRA_STEP, stepM);
        ContextCompat.startForegroundService(context, i);
    }

    public static void stop(Context context) {
        new TrackState(context).end();
        context.startService(new Intent(context, TrackRecorderService.class).setAction(ACTION_STOP));
    }

    static File alertsFile(Context context) {
        return new File(dir(context), "alerts.json");
    }

    /**
     * The page's alerts for the hike it is walking: the running service takes them now, and any
     * that starts later reads them from the file. The same hike along the same line, or that line
     * turned round, carries on where it was (what has been alerted, the way back); anything else
     * starts from the page's seed when it sends one (alerts turned on mid-hike), else afresh.
     *
     * @throws IOException when the file could not be written: a running service alerts all the
     *     same, but one restarted would not
     */
    public static void setAlerts(Context context, AlertPayload payload) throws IOException {
        File file = alertsFile(context);
        TrackLog log = new TrackLog(dir(context));
        synchronized (ALERTS) {
            TrackRecorderService s = running;
            AlertPlanner.State state = null;
            if (s != null) {
                if (s.planner != null) state = AlertPayload.carried(s.alertPayload, s.planner.state(), payload);
            } else {
                AlertPayload.Stored old = loadAlerts(file, log);
                if (old != null) state = AlertPayload.carried(old.payload(), old.state(), payload);
            }
            AlertPlanner planner = payload.planner(state);
            if (s != null) {
                s.alertPayload = payload;
                s.planner = planner;
            }
            log.event("alerts", "set hikeId=" + payload.hikeId() + " items=" + payload.items().size()
                    + (state != null ? " kept" : payload.seed() != null ? " seeded phase=" + payload.seed().phase() : " fresh")
                + (s == null ? " service=off" : ""));
            try {
                AlertPayload.save(file, payload, planner.state());
            } catch (IOException e) {
                log.event("alerts-save-failed", String.valueOf(e.getMessage()));
                throw e;
            }
        }
    }

    /** No more alerts: the hike is over, or the page no longer wants them. */
    public static void clearAlerts(Context context) {
        synchronized (ALERTS) {
            TrackRecorderService s = running;
            if (s != null) {
                s.alertPayload = null;
                s.planner = null;
                s.shownKind = null;
            }
            alertsFile(context).delete();
        }
        cancelAlert(context);
        new TrackLog(dir(context)).event("alerts", "cleared");
    }

    /** Empties the track. If it is not being recorded, there is nothing left to carry on. */
    public static void clear(Context context) {
        synchronized (PAUSED) {
            TrackStore.shared(dir(context)).clear();
            boolean recording = new TrackState(context).recording();
            PAUSED.cleared(recording);
            if (!recording) cancel(context, PAUSED_ID);
        }
    }

    /** Takes down the alert on show, if any. */
    private static void cancelAlert(Context context) {
        cancel(context, ALERT_ID);
    }

    /** Quietly: no notification to cancel is nothing to do. */
    private static void cancel(Context context, int id) {
        try {
            NotificationManagerCompat.from(context).cancel(id);
        } catch (RuntimeException ignored) {
            // nothing shown, or no notifications: nothing to take down
        }
    }

    /** The stored alerts, or null; a file that can't be read as them is deleted. */
    private static AlertPayload.Stored loadAlerts(File file, TrackLog log) {
        try {
            return AlertPayload.load(file);
        } catch (IOException e) {
            log.event("alerts-unreadable", String.valueOf(e.getMessage()));
            return null;
        } catch (RuntimeException e) {
            log.event("alerts-corrupt", e.getClass().getSimpleName() + ": " + e.getMessage() + " (deleted)");
            file.delete();
            return null;
        }
    }

    public static void setStep(Context context, double stepM) {
        TrackState state = new TrackState(context);
        state.setStep(stepM);
        if (state.recording()) {
            context.startService(new Intent(context, TrackRecorderService.class).setAction(ACTION_STEP).putExtra(EXTRA_STEP, stepM));
        }
    }

    private TrackState state;
    private TrackStore store;
    private TrackLog log;
    private FusedLocationProviderClient client;
    private HandlerThread thread;
    private volatile boolean watching;
    private volatile double stepM = 15;
    /** When the last battery line was written, by the clock that keeps counting while the phone sleeps. */
    private volatile long batteryAtMs;
    /** The pocket alerts of the hike being walked, or null for none. Both guarded by ALERTS. */
    private AlertPayload alertPayload;
    private AlertPlanner planner;
    /** The kind of the alert last shown ("close" or "off"), or null. Only the recorder thread sets it. */
    private volatile String shownKind;

    /** What one batch gave the alerts: what to raise, and whether it came back on the route. */
    private record Fed(List<AlertPlanner.Alert> alerts, boolean backOn) {}

    private final LocationCallback callback = new LocationCallback() {
        @Override
        public void onLocationResult(LocationResult result) {
            onBatch(result.getLocations());
        }

        @Override
        public void onLocationAvailability(LocationAvailability availability) {
            boolean on = availability.isLocationAvailable();
            log.event("availability", on ? "on" : "off");
            // Cleared by the page when the next point arrives.
            if (!on) problem("The phone has no GPS fix just now. Recording carries on when it gets one.", false);
        }
    };

    private final BroadcastReceiver power = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            // A reading as the charger comes and goes, so a short charge is not counted as battery
            // use. The broadcast says which: isCharging() can still be catching up.
            if (Intent.ACTION_POWER_CONNECTED.equals(intent.getAction())) logBattery(true);
            else if (Intent.ACTION_POWER_DISCONNECTED.equals(intent.getAction())) logBattery(false);
            else logPower();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        state = new TrackState(this);
        log = new TrackLog(dir(this));
        store = TrackStore.shared(dir(this));
        client = LocationServices.getFusedLocationProviderClient(this);
        makeChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            end();
            return START_NOT_STICKY;
        }
        if (ACTION_STEP.equals(action)) {
            stepM = intent.getDoubleExtra(EXTRA_STEP, stepM);
            log.event("step", "stepM=" + stepM);
            // Battery saver turned on or off mid-walk: ask the GPS again at the new rate.
            if (watching) request();
            return START_STICKY;
        }
        if (ACTION_START.equals(action)) {
            stepM = intent.getDoubleExtra(EXTRA_STEP, 15);
            if (!state.recording()) log.rotate();
            boolean resumed = state.recording();
            state.begin(stepM);
            begin(resumed ? "resume" : "start", true);
            return START_STICKY;
        }
        // Restarted by Android after it killed the process, with no instructions: carry on the
        // same track if one was recording.
        if (!state.recording()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        stepM = state.stepM();
        begin("resume", false);
        return START_STICKY;
    }

    private void begin(String kind, boolean byApp) {
        log.event(kind, (byApp ? "by=app" : "by=android") + " stepM=" + stepM + " points=" + store.count());
        logPower();
        logBattery();
        try {
            Notification n = notification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
        } catch (RuntimeException e) {
            // Android refuses a location service started while the app is not in view (a restart
            // after a kill can be one). That recording carries on when the app is next opened. One the
            // app asked for is over: the page would otherwise say that it records when nothing does.
            log.event("refused", e.getClass().getSimpleName() + ": " + e.getMessage());
            Refusal refusal = Refusal.of(byApp);
            problem(refusal.message, refusal.ended);
            if (refusal.ended) end();
            else stopSelf();
            return;
        }
        synchronized (PAUSED) {
            PAUSED.started();
            cancel(this, PAUSED_ID);
        }
        if (watching) {
            // Started again with perhaps another step: ask at that step's rate.
            request();
            return;
        }
        thread = new HandlerThread("track-recorder");
        thread.start();
        if (!request()) return;
        watching = true;
        synchronized (ALERTS) {
            running = this;
            // A restart mid-walk alerts on where the last service was.
            AlertPayload.Stored stored = loadAlerts(alertsFile(this), log);
            if (stored != null) {
                try {
                    alertPayload = stored.payload();
                    planner = alertPayload.planner(stored.state());
                    log.event("alerts", "loaded hikeId=" + alertPayload.hikeId() + (stored.state() == null ? " fresh" : " kept"));
                } catch (RuntimeException e) {
                    log.event("alerts-corrupt", e.getClass().getSimpleName() + ": " + e.getMessage() + " (deleted)");
                    alertPayload = null;
                    planner = null;
                    alertsFile(this).delete();
                }
            }
        }
        IntentFilter filter = new IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        filter.addAction(Intent.ACTION_POWER_CONNECTED);
        filter.addAction(Intent.ACTION_POWER_DISCONNECTED);
        registerReceiver(power, filter);
    }

    /** Asks for fixes, or asks again with the other delivery: the same callback replaces the old ask. */
    private synchronized boolean request() {
        boolean inView = live;
        GpsPlan plan = GpsPlan.forStep(stepM);
        LocationRequest request = new LocationRequest.Builder(
                plan.highAccuracy ? Priority.PRIORITY_HIGH_ACCURACY : Priority.PRIORITY_BALANCED_POWER_ACCURACY, plan.intervalMs)
                .setMinUpdateIntervalMillis(plan.minIntervalMs)
                .setMinUpdateDistanceMeters(plan.minDistanceM)
                .setMaxUpdateDelayMillis(inView ? 0 : plan.maxDelayMs)
                // Never an old position the phone happens to remember: it would start the track
                // with a straight line from wherever that was.
                .setMaxUpdateAgeMillis(0)
                .build();
        try {
            client.requestLocationUpdates(request, callback, thread.getLooper());
            log.event("delivery", (inView ? "as-made (app in view)" : "batched (app out of view)") + " " + plan);
            return true;
        } catch (SecurityException e) {
            log.event("refused", "location permission: " + e.getMessage());
            problem("Location is off for Spoorsny, so it can't record. Allow it in the phone's settings.", true);
            end();
            return false;
        }
    }

    /** One delivery from Android: every fix in it is judged, oldest first. */
    private void onBatch(List<Location> fixes) {
        // Checked here, not on a timer: a timer stops while the phone sleeps, and a delivery wakes it.
        if (watching && SystemClock.elapsedRealtime() - batteryAtMs >= BATTERY_EVERY_MS) logBattery();
        long now = System.currentTimeMillis();
        int kept = 0;
        long oldestAge = 0;
        long newestAge = 0;
        for (int i = 0; i < fixes.size(); i++) {
            Location l = fixes.get(i);
            long age = now - l.getTime();
            if (i == 0) oldestAge = age;
            newestAge = age;
            Point fix = new Point(0, l.getTime(), l.getLatitude(), l.getLongitude(),
                    l.hasAccuracy() ? l.getAccuracy() : Float.MAX_VALUE, l.hasAltitude() ? l.getAltitude() : null);
            if (!TrackFilter.accept(store.last(), fix, stepM)) continue;
            try {
                store.append(fix.timeMs, fix.lat, fix.lon, fix.accuracy, fix.altitude);
                kept++;
            } catch (IOException e) {
                log.event("write-failed", String.valueOf(e.getMessage()));
                problem("The recording couldn't be saved: the phone's storage refused it.", false);
            }
        }
        log.event("batch", "size=" + fixes.size() + " oldestAgeMs=" + oldestAge + " newestAgeMs=" + newestAge + " kept=" + kept);
        if (kept > 0) {
            Listener l = listener;
            if (l != null) l.onPoints(store.lastSeq());
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIFICATION_ID, notification());
        }
        // After the points are safe: an alert that fails must never cost the track.
        try {
            Fed fed = feedAlerts(fixes);
            // Back on the route: an off-route alert still showing is out of date, so it goes quietly.
            if (fed.backOn() && "off".equals(shownKind)) {
                cancelAlert(this);
                shownKind = null;
                log.event("alert", "cancelled by=back-on");
            }
            raise(fed.alerts());
        } catch (RuntimeException e) {
            log.event("alert-failed", e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    /**
     * Every fix of the batch to the planner, oldest first, whether or not the track kept it.
     * The planner's state is written only when an alert fires or the way turns back. An off-route
     * alert is dropped when the same batch has come back on the route by its end.
     */
    private Fed feedAlerts(List<Location> fixes) {
        synchronized (ALERTS) {
            if (planner == null) return new Fed(List.of(), false);
            String phase = planner.state().phase();
            boolean wasOff = planner.isOff();
            List<AlertPlanner.Alert> alerts = new ArrayList<>();
            RuntimeException failed = null;
            int failures = 0;
            for (Location l : fixes) {
                try {
                    alerts.addAll(planner.onFix(l.getLongitude(), l.getLatitude(),
                            l.hasAccuracy() ? l.getAccuracy() : Float.MAX_VALUE, l.getTime()));
                } catch (RuntimeException e) {
                    failures++;
                    if (failed == null) failed = e;
                }
            }
            if (failed != null) {
                log.event("alert-failed", "fixes=" + failures + " " + failed.getClass().getSimpleName() + ": " + failed.getMessage());
            }
            boolean onNow = !planner.isOff();
            if (onNow) {
                for (int i = alerts.size() - 1; i >= 0; i--) {
                    if ("off".equals(alerts.get(i).kind())) {
                        AlertPlanner.Alert dropped = alerts.remove(i);
                        log.event("alert", TrackLog.alertDetail(dropped.kind(), dropped.text()) + " dropped by=back-on");
                    }
                }
            }
            AlertPlanner.State state = planner.state();
            if (!alerts.isEmpty() || !state.phase().equals(phase)) {
                try {
                    AlertPayload.save(alertsFile(this), alertPayload, state);
                } catch (IOException e) {
                    log.event("alerts-save-failed", String.valueOf(e.getMessage()));
                }
            }
            return new Fed(alerts, wasOff && onNow);
        }
    }

    /**
     * Logs every alert, and shows the newest: older ones in the same late batch would be replaced
     * a moment later, each with its own buzz.
     */
    private void raise(List<AlertPlanner.Alert> alerts) {
        if (alerts.isEmpty()) return;
        for (int i = 0; i < alerts.size() - 1; i++) {
            log.event("alert", TrackLog.alertDetail(alerts.get(i).kind(), alerts.get(i).text()) + " superseded");
        }
        AlertPlanner.Alert newest = alerts.get(alerts.size() - 1);
        boolean shown;
        try {
            shown = show(newest);
        } catch (RuntimeException e) {
            log.event("alert-failed", "notify " + e.getClass().getSimpleName() + ": " + e.getMessage());
            shown = false;
        }
        if (shown) shownKind = newest.kind();
        log.event("alert", TrackLog.alertDetail(newest.kind(), newest.text()) + (shown ? "" : " notifications=off"));
    }

    /** Shows the alert, unless notifications are off for Spoorsny or for its alerts. */
    private boolean show(AlertPlanner.Alert alert) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null || !NotificationManagerCompat.from(this).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = nm.getNotificationChannel(ALERT_CHANNEL);
            if (channel == null) {
                channel = new NotificationChannel(ALERT_CHANNEL, "Alerts in your pocket", NotificationManager.IMPORTANCE_HIGH);
                channel.setDescription("A landmark close ahead, or leaving the route, while you hike with the phone away");
                channel.enableVibration(true);
                channel.setVibrationPattern(SHORT_SHORT);
                channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(channel);
            } else if (channel.getImportance() == NotificationManager.IMPORTANCE_NONE) {
                return false;
            }
        }
        PendingIntent open = PendingIntent.getActivity(this, 2,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        nm.notify(ALERT_ID, new NotificationCompat.Builder(this, ALERT_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_track)
                .setContentTitle(alert.text())
                .setContentIntent(open)
                .setAutoCancel(true)
                .setTimeoutAfter(ALERT_TIMEOUT_MS)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVibrate(SHORT_SHORT)
                .build());
        return true;
    }

    private void end() {
        state.end();
        boolean alerts;
        synchronized (ALERTS) {
            alerts = planner != null;
            stopWatching();
            // The hike's alerts end with its recording; the page sets them again as it resumes.
            if (alertsFile(this).delete()) {
                alerts = true;
                log.event("alerts", "cleared by=stop");
            }
        }
        cancelAlert(this);
        shownKind = null;
        logBattery();
        log.event("stop", "points=" + store.count());
        stopForeground(true);
        sayPaused(alerts);
        stopSelf();
        Listener l = listener;
        if (l != null) new Handler(getMainLooper()).post(l::onStopped);
    }

    /** An ordinary notification, silent and swiped away like any other, until the recording goes on or its track is gone. */
    private void sayPaused(boolean alerts) {
        synchronized (PAUSED) {
            if (!PAUSED.paused(store.count())) {
                cancel(this, PAUSED_ID);
                return;
            }
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm == null) return;
                nm.notify(PAUSED_ID, new NotificationCompat.Builder(this, CHANNEL)
                        .setSmallIcon(R.drawable.ic_stat_track)
                        .setContentTitle(PausedNotice.title(alerts))
                        .setContentText(PausedNotice.TEXT)
                        .setContentIntent(openApp())
                        .setOnlyAlertOnce(true)
                        .setPriority(NotificationCompat.PRIORITY_LOW)
                        .build());
            } catch (RuntimeException e) {
                log.event("paused-notice-failed", e.getClass().getSimpleName() + ": " + e.getMessage());
            }
        }
    }

    private void stopWatching() {
        if (!watching) return;
        watching = false;
        synchronized (ALERTS) {
            running = null;
            alertPayload = null;
            planner = null;
        }
        client.removeLocationUpdates(callback);
        try {
            unregisterReceiver(power);
        } catch (IllegalArgumentException ignored) {
            // not registered
        }
        if (thread != null) thread.quitSafely();
    }

    @Override
    public void onDestroy() {
        if (watching) log.event("destroyed", "while recording");
        stopWatching();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void problem(String message, boolean ended) {
        Listener l = listener;
        if (l != null) new Handler(getMainLooper()).post(() -> l.onProblem(message, ended));
    }

    private void logPower() {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm == null) return;
        log.event("power", "saveMode=" + pm.isPowerSaveMode() + " unrestricted=" + pm.isIgnoringBatteryOptimizations(getPackageName())
                + " idle=" + pm.isDeviceIdleMode());
    }

    private void logBattery() {
        logBattery(null);
    }

    /** @param charging what a charger broadcast said, or null to ask the phone */
    private void logBattery(Boolean charging) {
        batteryAtMs = SystemClock.elapsedRealtime();
        try {
            BatteryManager bm = (BatteryManager) getSystemService(BATTERY_SERVICE);
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (bm == null || pm == null) return;
            log.event("battery", TrackLog.batteryDetail(bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY),
                    charging != null ? charging : TrackLog.onPower(plugged(this), bm.isCharging()), pm.isInteractive()));
        } catch (RuntimeException ignored) {
            // a reading that can't be taken must not disturb the recording
        }
    }

    /** BatteryManager.EXTRA_PLUGGED from the sticky battery broadcast, or -1 when it can't be read. */
    static int plugged(Context context) {
        Intent battery = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return battery == null ? -1 : battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1);
    }

    /** Also where the phone has it already: its name and description then follow the app's, and what the hiker set for it stays. */
    private void makeChannel() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || nm == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Recording", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Shown while Spoorsny records your hike");
        nm.createNotificationChannel(channel);
    }

    private PendingIntent openApp() {
        return PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification notification() {
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, TrackRecorderService.class).setAction(ACTION_STOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        int points = store.count();
        return new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_track)
                .setContentTitle("Recording your hike")
                .setContentText(points == 1 ? "1 point saved" : points + " points saved")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(openApp())
                // The track is kept, and the app carries it on: a pause, on a hike or not.
                .addAction(0, "Pause recording", stop)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
    }
}
