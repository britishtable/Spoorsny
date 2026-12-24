package za.kaapspoor.server.social;

import za.kaapspoor.server.web.BadRequestException;

/** What a comment may hold: 1 to 1,000 characters of plain text, line breaks and emoji included. */
final class CommentText {

    static final int MAX = 1000;
    static final String EMPTY = "Write something first.";
    static final String TOO_LONG = "A comment can be at most 1,000 characters.";

    private CommentText() {}

    /**
     * The text as it is stored: trimmed, with line breaks as \n, and without control, direction-changing and other
     * invisible characters. The two joiners stay, for emoji and for scripts that need them.
     */
    static String clean(String raw) {
        StringBuilder out = new StringBuilder();
        boolean visible = false;
        for (int c : (raw == null ? "" : raw).replace("\r\n", "\n").replace('\r', '\n').codePoints().toArray()) {
            int type = Character.getType(c);
            boolean joiner = c == 0x200C || c == 0x200D;
            if (c == '\t') {
                c = ' ';
            } else if (c != '\n' && !joiner && (type == Character.CONTROL || type == Character.FORMAT
                    || type == Character.PRIVATE_USE || type == Character.SURROGATE || type == Character.LINE_SEPARATOR
                    || type == Character.PARAGRAPH_SEPARATOR || looksBlank(c))) {
                continue;
            }
            visible |= !joiner && !space(c) && type != Character.NON_SPACING_MARK && type != Character.ENCLOSING_MARK;
            out.appendCodePoint(c);
        }
        if (!visible) {
            throw new BadRequestException(EMPTY);
        }
        int from = 0;
        int to = out.length();
        while (space(out.charAt(from))) from++;
        while (space(out.charAt(to - 1))) to--;
        String text = out.substring(from, to);
        if (text.codePointCount(0, text.length()) > MAX) {
            throw new BadRequestException(TOO_LONG);
        }
        return text;
    }

    /** Every space character is one char long, so this serves chars and code points alike. */
    private static boolean space(int c) {
        return Character.isWhitespace(c) || Character.getType(c) == Character.SPACE_SEPARATOR;
    }

    /** Hangul fillers and the braille blank: a letter or symbol to Unicode, nothing to the eye. */
    private static boolean looksBlank(int c) {
        return c == 0x115F || c == 0x1160 || c == 0x3164 || c == 0xFFA0 || c == 0x2800;
    }
}
