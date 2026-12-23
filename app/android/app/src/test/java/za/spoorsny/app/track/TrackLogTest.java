package za.spoorsny.app.track;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class TrackLogTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static List<String> lines(File f) throws Exception {
        return Files.readAllLines(f.toPath(), StandardCharsets.UTF_8);
    }

    @Test
    public void writesOneTimedLinePerEvent() throws Exception {
        File dir = tmp.newFolder();
        TrackLog log = new TrackLog(dir);
        log.event("start", "stepM=15");
        log.event("batch", "size=3 kept=2");
        List<String> got = lines(new File(dir, "log.txt"));
        assertEquals(2, got.size());
        assertTrue(got.get(0), got.get(0).matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z start stepM=15"));
        assertTrue(got.get(1).endsWith(" batch size=3 kept=2"));
    }

    @Test
    public void keepsThePreviousRecordingsLogWhenANewOneStarts() throws Exception {
        File dir = tmp.newFolder();
        TrackLog log = new TrackLog(dir);
        log.event("start", "first");
        log.rotate();
        log.event("start", "second");
        assertTrue(lines(new File(dir, "log.prev.txt")).get(0).endsWith(" start first"));
        assertEquals(1, lines(new File(dir, "log.txt")).size());
        log.rotate();
        log.event("start", "third");
        assertTrue(lines(new File(dir, "log.prev.txt")).get(0).endsWith(" start second"));
        assertEquals(2, log.files().length);
    }

    @Test
    public void anAlertLineSaysItsKindAndWords() {
        assertEquals("kind=close Wally's Cave, 120 m ahead, on your left",
                TrackLog.alertDetail("close", "Wally's Cave, 120 m ahead, on your left"));
        assertEquals("kind=off Off route by 64 m", TrackLog.alertDetail("off", "Off route by 64 m"));
    }

    @Test
    public void listsOnlyTheFilesThatExist() throws Exception {
        TrackLog log = new TrackLog(tmp.newFolder());
        assertEquals(0, log.files().length);
        log.rotate();
        log.event("start", "x");
        assertEquals(1, log.files().length);
        assertFalse(log.files()[0].getName().contains("prev"));
    }

    @Test
    public void writesABatteryLineThatParsesBack() throws Exception {
        File dir = tmp.newFolder();
        TrackLog log = new TrackLog(dir);
        log.event("battery", TrackLog.batteryDetail(83, false, true));
        log.event("battery", TrackLog.batteryDetail(100, true, false));
        List<String> got = lines(new File(dir, "log.txt"));
        Pattern line = Pattern.compile("\\S+Z battery level=(\\d+) charging=(true|false) screen=(on|off)");
        Matcher first = line.matcher(got.get(0));
        assertTrue(got.get(0), first.matches());
        assertEquals(83, Integer.parseInt(first.group(1)));
        assertEquals("false", first.group(2));
        assertEquals("on", first.group(3));
        Matcher second = line.matcher(got.get(1));
        assertTrue(got.get(1), second.matches());
        assertEquals(100, Integer.parseInt(second.group(1)));
        assertEquals("true", second.group(2));
        assertEquals("off", second.group(3));
    }

    @Test
    public void writesAnUnknownLevelWhenThePhoneGivesNoPercentage() {
        assertEquals("level=unknown charging=false screen=off", TrackLog.batteryDetail(Integer.MIN_VALUE, false, false));
        assertEquals("level=unknown charging=false screen=off", TrackLog.batteryDetail(-1, false, false));
        assertEquals("level=unknown charging=false screen=off", TrackLog.batteryDetail(101, false, false));
        assertEquals("level=0 charging=false screen=off", TrackLog.batteryDetail(0, false, false));
    }

    @Test
    public void countsAFullPhoneOnAPowerBankAsCharging() {
        // BatteryManager.BATTERY_PLUGGED_USB: plugged in, though a full battery says it is not charging.
        assertTrue(TrackLog.onPower(2, false));
        assertTrue(TrackLog.onPower(0, true));
        assertEquals(false, TrackLog.onPower(0, false));
        // No battery broadcast to read: the phone's own answer.
        assertTrue(TrackLog.onPower(-1, true));
        assertEquals(false, TrackLog.onPower(-1, false));
    }

    @Test
    public void writesAMarkAsItsNameAndWholeMilliseconds() throws Exception {
        File dir = tmp.newFolder();
        new TrackLog(dir).event("mark", TrackLog.markDetail("map-first-idle", 1234.6, true));
        String got = lines(new File(dir, "log.txt")).get(0);
        assertTrue(got, got.endsWith("Z mark map-first-idle 1235 process=first"));
        assertEquals("map-style-loaded 700 process=again", TrackLog.markDetail("map-style-loaded", 700, false));
    }
}
