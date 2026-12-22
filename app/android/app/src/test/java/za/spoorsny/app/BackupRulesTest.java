package za.spoorsny.app;

import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.Test;

/**
 * Android's backup keeps hikes, tracks and route notes (the web view's data) across a new phone,
 * but never the sign-in (its key is in the Keystore, which no backup carries, and a token must not
 * travel anyway), the downloaded maps (hundreds of MB, over the 25 MB backup limit, and downloaded
 * again), or a recording in progress.
 */
public class BackupRulesTest {
    private static String read(String path) throws Exception {
        return new String(Files.readAllBytes(Path.of(path)), StandardCharsets.UTF_8);
    }

    private static void excludesEverythingUnsafe(String rules, String where) {
        assertTrue(where + ": sign-in", rules.contains("domain=\"sharedpref\" path=\"WSSecureStorageSharedPreferences.xml\""));
        assertTrue(where + ": recorder state", rules.contains("domain=\"sharedpref\" path=\"track.xml\""));
        assertTrue(where + ": recording in progress", rules.contains("domain=\"file\" path=\"track\""));
        assertTrue(where + ": downloaded maps", rules.contains("domain=\"file\" path=\"packs\""));
    }

    @Test
    public void backupIsOnWithRulesForOldAndNewAndroid() throws Exception {
        String manifest = read("src/main/AndroidManifest.xml");
        assertTrue(manifest.contains("android:allowBackup=\"true\""));
        assertTrue(manifest.contains("android:fullBackupContent=\"@xml/backup_rules\""));
        assertTrue(manifest.contains("android:dataExtractionRules=\"@xml/data_extraction_rules\""));
    }

    @Test
    public void bothRuleFilesLeaveOutTheSignInTheMapsAndTheRecording() throws Exception {
        excludesEverythingUnsafe(read("src/main/res/xml/backup_rules.xml"), "backup_rules (Android 11 and older)");
        String extraction = read("src/main/res/xml/data_extraction_rules.xml");
        String cloud = extraction.substring(extraction.indexOf("<cloud-backup"), extraction.indexOf("</cloud-backup>"));
        String transfer = extraction.substring(extraction.indexOf("<device-transfer"), extraction.indexOf("</device-transfer>"));
        excludesEverythingUnsafe(cloud, "cloud-backup");
        excludesEverythingUnsafe(transfer, "device-transfer");
    }
}
