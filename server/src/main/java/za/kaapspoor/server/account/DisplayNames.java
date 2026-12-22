package za.kaapspoor.server.account;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import za.kaapspoor.server.web.BadRequestException;

public final class DisplayNames {

    static final int MAX_CODE_POINTS = 40;

    private DisplayNames() {}

    /** At most this many combining marks on one letter: enough for any script, too few for "Zalgo" text. */
    static final int MAX_MARKS = 4;

    static final String RESERVED = "Choose another name: that one could be mistaken for Spoorsny itself.";

    /** Names that would pass for the app or its staff, compared on letters only, case and width folded. */
    private static final Set<String> RESERVED_EXACT = Set.of("admin", "administrator", "moderator", "formermember",
            "support", "official");
    private static final List<String> RESERVED_PARTS = List.of("spoorsny", "kaapspoor");

    /**
     * Returns the name tidied (NFC, each run of spaces made one space, trimmed), or throws
     * {@link BadRequestException} (mapped to 400) if unusable. Names in any script are welcome; what is
     * refused is what can hide or disguise: control and invisible formatting characters (right-to-left
     * overrides, zero-width spaces), private-use and unassigned code points, floods of combining marks,
     * and names that pass for Spoorsny. A zero-width joiner or non-joiner is kept between two visible
     * characters, where Persian, Indic scripts and emoji need it.
     */
    public static String validate(String name) {
        if (name == null) {
            throw new BadRequestException("Display name is required");
        }
        // collapseSpaces also drops spaces at both ends. Not trim(): it would quietly remove control
        // characters at the ends instead of refusing them.
        String tidy = collapseSpaces(Normalizer.normalize(name, Normalizer.Form.NFC));
        if (tidy.isEmpty()) {
            throw new BadRequestException("Display name must not be blank");
        }
        if (tidy.codePointCount(0, tidy.length()) > MAX_CODE_POINTS) {
            throw new BadRequestException("Display name must be at most " + MAX_CODE_POINTS + " characters");
        }
        checkCharacters(tidy);
        checkReserved(tidy);
        return tidy;
    }

    private static String collapseSpaces(String s) {
        StringBuilder out = new StringBuilder(s.length());
        boolean space = false;
        for (int i = 0; i < s.length(); ) {
            int c = s.codePointAt(i);
            i += Character.charCount(c);
            if (c == '\t' || Character.getType(c) == Character.SPACE_SEPARATOR) {
                space = true;
                continue;
            }
            if (space && !out.isEmpty()) out.append(' ');
            space = false;
            out.appendCodePoint(c);
        }
        return out.toString();
    }

    private static void checkCharacters(String s) {
        int[] cps = s.codePoints().toArray();
        int marks = 0;
        for (int i = 0; i < cps.length; i++) {
            int c = cps[i];
            int type = Character.getType(c);
            if (c == 0x200C || c == 0x200D) {
                if (i == 0 || i == cps.length - 1 || !visible(cps[i - 1]) || !visible(cps[i + 1])) {
                    throw unusable();
                }
                continue;
            }
            if (BLANK_LOOKING.contains(c)) throw unusable();
            switch (type) {
                case Character.CONTROL, Character.FORMAT, Character.PRIVATE_USE, Character.SURROGATE,
                        Character.UNASSIGNED, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> throw unusable();
                default -> { }
            }
            if (type == Character.NON_SPACING_MARK || type == Character.ENCLOSING_MARK) {
                if (++marks > MAX_MARKS) throw unusable();
            } else {
                marks = 0;
            }
        }
    }

    /** Not a space and not itself invisible: something a joiner may stand beside. */
    private static boolean visible(int c) {
        int type = Character.getType(c);
        return c != ' ' && type != Character.FORMAT && type != Character.CONTROL;
    }

    private static void checkReserved(String s) {
        String folded = Normalizer.normalize(s, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .codePoints().filter(Character::isLetter)
                .collect(StringBuilder::new, StringBuilder::appendCodePoint, StringBuilder::append).toString();
        if (RESERVED_EXACT.contains(folded) || RESERVED_PARTS.stream().anyMatch(folded::contains)) {
            throw new BadRequestException(RESERVED);
        }
    }

    /** Hangul fillers and the braille blank: a letter or symbol to Unicode, nothing to the eye. */
    private static final java.util.Set<Integer> BLANK_LOOKING = java.util.Set.of(0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800);

    private static BadRequestException unusable() {
        return new BadRequestException("Display name can't use invisible, control or direction-changing characters");
    }

    /** First letter of each of the first two words, upper-cased: "sam van wyk" gives "SV". */
    public static String initials(String name) {
        StringBuilder out = new StringBuilder();
        int words = 0;
        for (String word : name.trim().split("\\s+")) {
            if (word.isEmpty() || words == 2) {
                continue;
            }
            out.appendCodePoint(word.codePointAt(0));
            words++;
        }
        return out.toString().toUpperCase(Locale.ROOT);
    }
}
