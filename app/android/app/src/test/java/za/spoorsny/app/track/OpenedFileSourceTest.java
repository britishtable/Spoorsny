package za.spoorsny.app.track;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Which opened or shared files Spoorsny reads: another app's content only, never a path of its own choosing. */
public class OpenedFileSourceTest {
    private static final String APP = "za.spoorsny.app";

    @Test
    public void readsContentFromAnotherApp() {
        assertTrue(OpenedFilePlugin.acceptable("content", "com.android.providers.downloads.documents", APP));
        assertTrue(OpenedFilePlugin.acceptable("CONTENT", "com.whatsapp.provider.media", APP));
    }

    @Test
    public void refusesFilePathsWhichAnyAppCouldPointAtSpoorsnysOwnData() {
        assertFalse(OpenedFilePlugin.acceptable("file", null, APP));
        assertFalse(OpenedFilePlugin.acceptable("file", "", APP));
    }

    @Test
    public void refusesSpoorsnysOwnProviders() {
        assertFalse(OpenedFilePlugin.acceptable("content", APP + ".fileprovider", APP));
        assertFalse(OpenedFilePlugin.acceptable("content", APP, APP));
    }

    @Test
    public void refusesAnythingElse() {
        assertFalse(OpenedFilePlugin.acceptable(null, null, APP));
        assertFalse(OpenedFilePlugin.acceptable("https", "example.com", APP));
        assertFalse(OpenedFilePlugin.acceptable("content", null, APP));
    }
}
