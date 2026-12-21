package za.spoorsny.app.track;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * A file another app opened or shared with Spoorsny (a GPX track from Files, a chat, an
 * email). Android reads its text here, while it still holds the permission to, and keeps it
 * until the page takes it: the page may not have started yet when the file arrives.
 */
@CapacitorPlugin(name = "OpenedFile")
public class OpenedFilePlugin extends Plugin {
    /** The same limit the page's GPX reader has. */
    private static final int MAX_BYTES = 20_000_000;

    private JSObject pending;

    @Override
    public void load() {
        read(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        read(intent);
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSObject file;
        synchronized (this) {
            file = pending;
            pending = null;
        }
        call.resolve(new JSObject().put("file", file == null ? JSObject.NULL : file));
    }

    private static Uri uriOf(Intent intent) {
        if (intent == null) return null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) return intent.getData();
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            return intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        return null;
    }

    /**
     * Only another app's content is read. A file:// path, or a content:// address of Spoorsny's own
     * providers, would be read with Spoorsny's own permissions, so any app on the phone could make it open
     * its private files (the sign-in, recorded tracks) and hand them to the page. Senders on any Android
     * Spoorsny supports share content:// addresses, so nothing real is lost.
     */
    static boolean acceptable(String scheme, String authority, String ownPackage) {
        if (scheme == null || !"content".equalsIgnoreCase(scheme)) return false;
        if (authority == null || authority.isEmpty()) return false;
        String a = authority.toLowerCase(java.util.Locale.ROOT);
        String own = ownPackage.toLowerCase(java.util.Locale.ROOT);
        return !a.equals(own) && !a.startsWith(own + ".");
    }

    private void read(Intent intent) {
        final Uri uri = uriOf(intent);
        if (uri == null || !acceptable(uri.getScheme(), uri.getAuthority(), getContext().getPackageName())) return;
        // Taken once: the activity being rebuilt (a rotation) must not import the file again.
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(Intent.EXTRA_STREAM);
        new Thread(() -> {
            JSObject file = new JSObject().put("name", nameOf(uri));
            try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[65536];
                boolean tooBig = false;
                for (int n; in != null && (n = in.read(buffer)) > 0; ) {
                    out.write(buffer, 0, n);
                    if (out.size() > MAX_BYTES) {
                        tooBig = true;
                        break;
                    }
                }
                if (tooBig) file.put("tooBig", true);
                else if (in != null) file.put("text", new String(out.toByteArray(), StandardCharsets.UTF_8));
            } catch (Exception e) {
                // No text: the page says the file could not be read.
            }
            synchronized (this) {
                pending = file;
            }
            notifyListeners("opened", new JSObject());
        }, "opened-file").start();
    }

    private String nameOf(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception ignored) {
            // Some providers answer no questions about their files.
        }
        String last = uri.getLastPathSegment();
        return last == null ? "Imported track.gpx" : last;
    }
}
