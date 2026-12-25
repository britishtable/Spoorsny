package za.kaapspoor.server.errors;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class ScrubTest {

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
        "no account for sam.k+1@example.co.za here | no account for [email] here",
        "photo 3f2b8c1e-0a4d-4e6f-9b7a-1c2d3e4f5a6b is gone | photo [id] is gone",
        "at -33.9628,18.4098 now | at [position] now",
        "at 18.41 -33.96 now | at [position] now",
        "at -33.9/18.4 now | at [position] now",
        "POINT(18.42 -33.95) is outside | [position] is outside",
        "LINESTRING Z (18.42 -33.95 12, 18.43 -33.96 14) broke | [position] broke",
        "lat=-34 lon=18 refused | lat=[position] lon=[position] refused",
        "start_lat: 12.5 | start_lat: [position]",
        "partner missing for -33.96 | partner missing for [position]",
        "offset 18.409812 | offset [position]",
        "33.96° S | [position]",
        "from 196.25.1.9 today | from [ip] today",
        "from 2c0f:f4c0:1:2:3:4:5:6 today | from [ip] today",
        "from 2c0f:f4c0::1 today | from [ip] today",
        "Bearer abc.def-ghi refused | Bearer [token] refused",
        "bad jwt eyJhbGciOi.eyJzdWIi.c2ln here | bad jwt [token] here",
        "refreshToken=abcd&x | refreshToken=[token]&x",
        "I/O error on GET https://api.met.no/x?lat=-33.9&lon=18.4 | I/O error on GET [url]",
        "GET /api/v1/people?q=Thandi failed | GET /api/v1/people?[query] failed",
        "hash 9f86d081884c7d659a2feaa0c55ad015 | hash [opaque]",
        "call 0821234567 | call [number]",
        "purchase opaquetokenletters.AO-J1OxKq_w-7Zz refused | purchase [purchase] refused",
        "order GPA.3345-1234-5678-90123..4 refunded | order [purchase] refunded",
        "subscription SUB_vsyqdmlzble3uii of CUS_xnxdt6s1zg1f4nx | subscription [purchase] of [purchase]",
        "key sk_test_abcdefgh refused | key [purchase] refused",
        "receipt=abcd&x | receipt=[token]&x",
        "reference: T6853abc declined | reference: [token] declined",
        "No static resource api/v1/admin/premium/tester-codes/ABCDEFGHJK. | No static resource api/v1/admin/premium/tester-codes/[code].",
        "at /t#c=ABCDEFGHJK now | at /t#c=[code] now"
    })
    void replacesWhatIsPersonal(String in, String out) {
        assertThat(Scrub.text(in)).isEqualTo(out);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "ERROR: null value in column \"note\" violates not-null constraint\n  Detail: Failing row contains (7, SECRETWORD).",
        "ERROR: duplicate key value violates unique constraint \"app_user_email_idx\"\n  Detail: Key (display_name)=(SECRETWORD) already exists.",
        "Text 'SECRETWORD day' could not be parsed at index 0",
        "invalid input syntax for type uuid: \"SECRETWORD\"",
        "Unexpected character in \"SECRETWORD never closed",
        "Authorization: Digest SECRETWORD",
        "Cookie: a=b; c=SECRETWORD",
        "{\"password\":\"SECRETWORD\"}",
        "{\"purchaseToken\":\"SECRETWORD\",\"receipt\":\"SECRETWORD\"}",
        "https://spoorsny.app/f/SECRETWORD",
    })
    void neverLetsAPersonsOwnTextThrough(String in) {
        assertThat(Scrub.text(in)).doesNotContain("SECRETWORD");
    }

    @Test
    void keepsWhatIsNeededToFindTheFault() {
        for (String s : new String[] {
            "Cannot invoke \"za.kaapspoor.server.photo.Photo.getId()\" because \"photo\" is null",
            "Index 3 out of bounds for length 3",
            "HikariPool-1 - Connection is not available, request timed out after 30000ms (total=10, active=10)",
            "null value in column \"route_id\" of relation \"hike\" violates not-null constraint",
            "it isn't there and it won't be at 12:30:05"}) {
            assertThat(Scrub.text(s)).isEqualTo(s);
        }
    }

    @Test
    void aLongMessageIsCutWithoutLeavingHalfAPosition() {
        String out = Scrub.text("x ".repeat(490) + "at lon lat 18.4 -33.9628 and more ".repeat(5));
        assertThat(out).endsWith("[cut]").doesNotContain("18.4").doesNotContain("33.9");
    }
}
