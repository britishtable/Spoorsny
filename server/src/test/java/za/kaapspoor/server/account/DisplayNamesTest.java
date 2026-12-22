package za.kaapspoor.server.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import za.kaapspoor.server.web.BadRequestException;

class DisplayNamesTest {

    @Test
    void unusableNamesAreBadRequests() {
        assertThatThrownBy(() -> DisplayNames.validate(null)).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> DisplayNames.validate("   ")).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> DisplayNames.validate("x".repeat(41)))
                .isInstanceOf(BadRequestException.class)
                .hasMessage("Display name must be at most 40 characters");
    }

    @Test
    void usableNameIsTrimmed() {
        assertThat(DisplayNames.validate("  Sam  ")).isEqualTo("Sam");
    }

    @Test
    void realNamesInAnyLanguageStayAsTyped() {
        for (String name : new String[] {
            "Thandi Mokoena", "Zoë van der Merwe", "Nguyễn Thị Minh", "Ngũgĩ wa Thiong'o", "O'Brien-Smith",
            "محمد علی", "דוד כהן", "張偉", "Сергей", "Ὀδυσσεύς", "ดวงใจ", "Δημήτρης", "Jean-Luc Picard",
            "مهرزاد‌نیا", // a Persian name joined by a zero-width non-joiner, as Persian is written
            "क्षत्रिय", "Kgosi 👨‍👩‍👧", // an emoji family is joined with zero-width joiners
        }) {
            assertThat(DisplayNames.validate(name)).as(name).isEqualTo(java.text.Normalizer.normalize(name, java.text.Normalizer.Form.NFC));
        }
    }

    @Test
    void decomposedLettersAreComposedSoOneNameHasOneSpelling() {
        assertThat(DisplayNames.validate("Zoe\u0308")).isEqualTo("Zoë");
    }

    @Test
    void blankLookingLettersAreRefused() {
        // m3: Hangul fillers and the braille blank are letters or symbols to Unicode but show as nothing.
        for (String name : new String[] {"\u3164\u3164", "Sam\u3164", "\u115f", "\u1160x", "Sam\uffa0", "\u2800\u2800",
                "Spoor\u3164sny"}) {
            assertThatThrownBy(() -> DisplayNames.validate(name)).as(name).isInstanceOf(BadRequestException.class);
        }
        assertThat(DisplayNames.validate("김민준")).isEqualTo("김민준");
    }

    @Test
    void runsOfSpaceBecomeOneSpace() {
        assertThat(DisplayNames.validate("Sam\u00a0\u00a0 van\tWyk")).isEqualTo("Sam van Wyk");
    }

    @Test
    void invisibleAndDirectionCharactersAreRefused() {
        for (String name : new String[] {
            "Sam\u202eknaB", // right-to-left override: shows as "SamBank" reversed
            "Sam\u2066x\u2069", "Sam\u200bson", "\u200dSam", "Sam\u200d", "Sa\u200d\u200dm", "Sam\ufeff",
            "Sam\u0000", "Sam\u0007", "Sam\u2028Line", "Sam\ue000", "Sam\u00ad",
            "Za\u0336\u0336\u0336\u0336\u0336lgo", // a flood of combining marks
        }) {
            assertThatThrownBy(() -> DisplayNames.validate(name)).as(name).isInstanceOf(BadRequestException.class);
        }
    }

    @Test
    void namesThatPassForSpoorsnyItselfAreRefused() {
        for (String name : new String[] {
            "Spoorsny", "Spoorsny Team", "spoorsny-support", "ＳＰＯＯＲＳＮＹ", "KaapSpoor", "Admin", "ADMINISTRATOR",
            "Moderator", "Former member",
        }) {
            assertThatThrownBy(() -> DisplayNames.validate(name)).as(name)
                    .isInstanceOf(BadRequestException.class).hasMessageContaining("Choose another name");
        }
        assertThat(DisplayNames.validate("Adminah Dlamini")).isEqualTo("Adminah Dlamini");
    }
}
