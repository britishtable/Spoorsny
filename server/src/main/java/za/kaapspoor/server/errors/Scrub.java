package za.kaapspoor.server.errors;

import io.sentry.SentryEvent;
import io.sentry.protocol.Contexts;
import io.sentry.protocol.Message;
import io.sentry.protocol.SentryException;
import io.sentry.protocol.SentryStackFrame;
import java.util.List;
import java.util.regex.Pattern;

/**
 * What is taken out of an error report before it leaves the server. The app's scrub.ts is the model; this is
 * stricter, because a report from the server needs less: which exception, where in the code, and a message
 * with everything personal replaced. Every other part of an event is dropped, not cleaned.
 */
final class Scrub {

    private Scrub() {}

    /** No report needs more of a message than this. */
    private static final int MAX_LENGTH = 1000;

    private static Pattern p(String regex) {
        return Pattern.compile(regex);
    }

    // What a database or a parser quotes back is the row or the text a person sent. Cut from there on.
    private static final Pattern ROW = p("(?is)\\b(?:Detail:|Where:|Failing row contains|Key \\().*");
    private static final Pattern HEADER = p("(?im)\\b((?:proxy-)?authorization|(?:set-)?cookie)(\"?\\s*[:=]).*$");
    private static final Pattern BEARER = p("(?i)\\b(Bearer|Basic)\\s+[\\w.~+/=-]+");
    private static final Pattern JWT = p("\\beyJ[\\w-]+(?:\\.[\\w-]*){1,2}");
    // What a shop knows a purchase by: Google's purchase tokens and order numbers, Paystack's codes, and either
    // side's keys. Any of them finds the person who paid.
    private static final Pattern PURCHASE = p("\\b[a-z]{10,}\\.AO-J1[\\w-]*|\\bGPA\\.[\\d-]+(?:\\.\\.\\d+)?"
            + "|\\b(?:SUB|CUS|AUTH|PLN)_\\w+|\\b(?:sk|pk|goog|whsec)_\\w{8,}");
    private static final Pattern TESTER_CODE = p("(tester-codes?/|#c=)[\\w%-]+");
    private static final Pattern SECRET = p("(?i)\\b(\\w*(?:token|password|secret|invite|api[_-]?key|signature|receipt"
            + "|reference|order[_-]?id|transaction[_-]?id|tester[_-]?code))"
            + "([\"']?\\s*[=:]\\s*[\"']?)(?!\\[)[^&\\s\"',;}]+");
    private static final Pattern URL = p("(?i)\\b[a-z][a-z0-9+.-]*://[^\\s\"'<>)\\]]*");
    private static final Pattern QUERY = p("\\?[\\w.%-]+=[^\\s\"'<>)]*");

    // A quoted name of a piece of the schema or the code is kept; any other quoted text may be a person's own.
    private static final String NAMED = "(?<=\\b(?:constraint|relation|column|table|function|index|invoke|because|field) )";
    private static final Pattern QUOTED = p("(?s)(" + NAMED + "\"[\\w.$<>()\\[\\],]+\")|\"[^\"]*(?:\"|$)"
            + "|(?<!\\w)'[^']*(?:'|$)|`[^`]*(?:`|$)");

    private static final Pattern EMAIL = p("[\\w.+-]{1,64}(?:@|%40)[\\w-]{1,63}(?:\\.[\\w-]{1,63}){0,8}");
    private static final Pattern UUID = p("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
    // A token, a hash or a geometry in hex: long, unbroken, and with a digit in it.
    private static final Pattern OPAQUE = p("(?<![\\w-])(?=[\\w-]*\\d)[\\w-]{24,}");

    private static final Pattern WKT = p("(?i)\\b(?:MULTI)?(?:POINT|LINESTRING|POLYGON)\\s*Z?M?\\s*\\("
            + "(?:[-\\d.,\\s()]*\\)|[-\\d.,\\s()]*)");
    private static final Pattern DEGREES = p("(?i)(?<![\\d.])-?\\d{1,3}\\.\\d+\\s*°\\s*[NSEW](?![a-z])");
    // Two decimals side by side, however they are parted.
    private static final Pattern PAIR = p("(?i)(?<![\\d.])-?\\d{1,3}\\.\\d+(?:\\s*[,;/]\\s*|%2C|\\s+)-?\\d{1,3}\\.\\d+");
    private static final Pattern KEYED = p("(?i)(?<![a-z])((?:\\w*_)?(?:latitude|longitude|lat|lon|lng)"
            + "[\"']?(?:\\s*[=:]\\s*|\\s+)[\"']?)-?\\d+(?:\\.\\d+)?");
    private static final Pattern LONE_LATITUDE = p("(?<![\\w.])-(?:2[2-9]|3[0-5])\\.\\d+");
    private static final Pattern PRECISE = p("(?<![\\w.])-?\\d{1,3}\\.\\d{4,}");
    private static final Pattern IPV4 = p("(?<![\\d.])(?:\\d{1,3}\\.){3}\\d{1,3}(?![\\d.])");
    private static final Pattern IPV6 = p("(?i)(?<![\\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}"
            + "|(?:[0-9a-f]{1,4}:){1,6}(?::[0-9a-f]{1,4}){1,6}|(?:[0-9a-f]{1,4}:){1,7}:|::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})"
            + "(?![\\w:])");
    private static final Pattern LONG_NUMBER = p("\\d{7,}");

    /** Free text made safe. */
    static String text(String s) {
        if (s == null) {
            return null;
        }
        String out = bounded(s);
        out = ROW.matcher(out).replaceAll("[row]");
        out = HEADER.matcher(out).replaceAll("$1$2 [header]");
        out = BEARER.matcher(out).replaceAll("$1 [token]");
        out = JWT.matcher(out).replaceAll("[token]");
        out = URL.matcher(out).replaceAll("[url]");
        out = QUERY.matcher(out).replaceAll("?[query]");
        out = PURCHASE.matcher(out).replaceAll("[purchase]");
        out = TESTER_CODE.matcher(out).replaceAll("$1[code]");
        out = SECRET.matcher(out).replaceAll("$1$2[token]");
        out = QUOTED.matcher(out).replaceAll(m -> m.group(1) != null
                ? java.util.regex.Matcher.quoteReplacement(m.group(1)) : "[text]");
        out = EMAIL.matcher(out).replaceAll("[email]");
        out = UUID.matcher(out).replaceAll("[id]");
        out = OPAQUE.matcher(out).replaceAll("[opaque]");
        for (Pattern position : List.of(WKT, DEGREES, PAIR)) {
            out = position.matcher(out).replaceAll("[position]");
        }
        out = KEYED.matcher(out).replaceAll("$1[position]");
        out = IPV4.matcher(out).replaceAll("[ip]");
        out = IPV6.matcher(out).replaceAll("[ip]");
        // Last, so that they never take half of a pair and leave the longitude.
        out = LONE_LATITUDE.matcher(out).replaceAll("[position]");
        out = PRECISE.matcher(out).replaceAll("[position]");
        return LONG_NUMBER.matcher(out).replaceAll("[number]");
    }

    /** The start of a long message, cut at a space and before any number the cut may have parted from its pair. */
    private static String bounded(String s) {
        if (s.length() <= MAX_LENGTH) {
            return s;
        }
        int end = MAX_LENGTH;
        while (end > 0 && !Character.isWhitespace(s.charAt(end - 1))) {
            end--;
        }
        return s.substring(0, end).replaceAll("[-\\d.,;\\s]{1,80}$", "") + " [cut]";
    }

    /** The event made safe, or null when it cannot be and must not be sent. */
    static SentryEvent event(SentryEvent e) {
        try {
            e.setUser(null);
            e.setRequest(null);
            e.setServerName(null);
            e.setTransaction(null);
            e.setBreadcrumbs(null);
            e.setExtras(null);
            e.setTags(null);
            e.setFingerprints(null);
            e.setModules(null);
            e.setThreads(null);

            // Only what the server itself runs on.
            Contexts all = e.getContexts();
            for (String key : java.util.Collections.list(all.keys())) {
                if (!List.of("runtime", "os", "trace").contains(key)) {
                    all.remove(key);
                }
            }

            Message message = e.getMessage();
            if (message != null) {
                message.setParams(null);
                message.setMessage(text(message.getMessage()));
                message.setFormatted(text(message.getFormatted()));
            }
            if (e.getExceptions() != null) {
                for (SentryException x : e.getExceptions()) {
                    x.setValue(text(x.getValue()));
                    if (x.getMechanism() != null) {
                        x.getMechanism().setData(null);
                        x.getMechanism().setMeta(null);
                        x.getMechanism().setDescription(null);
                    }
                    if (x.getStacktrace() != null && x.getStacktrace().getFrames() != null) {
                        for (SentryStackFrame frame : x.getStacktrace().getFrames()) {
                            frame.setVars(null);
                        }
                    }
                }
            }
            return e;
        } catch (RuntimeException unsafe) {
            return null;
        }
    }
}
