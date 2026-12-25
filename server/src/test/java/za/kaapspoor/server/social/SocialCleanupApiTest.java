package za.kaapspoor.server.social;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpMethod.DELETE;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.HttpMethod.PUT;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.account.ClaimedAccount;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.photo.PhotoFixtures;
import za.kaapspoor.server.social.SocialFixtures.Hiker;

/** What a block, a deleted hike and a deleted account take with them. A, B and D are all friends. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class SocialCleanupApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired ClaimedAccount claimed;
    @Autowired TransactionTemplate tx;

    SocialFixtures f;
    Hiker a;
    Hiker b;
    Hiker d;
    UUID hikeOfA;
    UUID hikeOfB;
    UUID hikeOfD;

    @BeforeEach
    void setUp() throws Exception {
        TestData.wipe(jdbc);
        f = new SocialFixtures(mvc, json, jdbc);
        a = f.hiker("Anna Owner");
        b = f.hiker("Ben Friend");
        d = f.hiker("Dan Friend");
        f.share.befriend(a.id(), b.id());
        f.share.befriend(a.id(), d.id());
        f.share.befriend(b.id(), d.id());
        hikeOfA = f.share.hike(a.id(), "FRIENDS", null);
        hikeOfB = f.share.hike(b.id(), "FRIENDS", null);
        hikeOfD = f.share.hike(d.id(), "FRIENDS", null);
        for (UUID hike : new UUID[] {hikeOfA, hikeOfB, hikeOfD}) {
            for (Hiker h : new Hiker[] {a, b, d}) {
                f.comment(h, hike, "Hello");
                f.react(h, hike); // the owner's own is refused
            }
        }
        assertThat(rows("comment")).isEqualTo(9);
        assertThat(rows("reaction")).isEqualTo(6);
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
    }

    private int rows(String table) {
        return f.count("select count(*) from " + table);
    }

    private int by(String table, Hiker who, UUID hike) {
        return f.count("select count(*) from " + table + " where user_id = ? and target_id = ?", who.id(), hike);
    }

    @Test
    void aBlockRemovesBothPeoplesWordsOnEachOthersHikesForGood() throws Exception {
        assertThat(f.status(a, PUT, "/blocks/" + b.id(), null)).isLessThan(300);
        for (String table : new String[] {"comment", "reaction"}) {
            assertThat(by(table, b, hikeOfA)).as(table).isZero();
            assertThat(by(table, a, hikeOfB)).as(table).isZero();
            // On a third person's hike what each said stays; the two just don't see each other's.
            assertThat(by(table, a, hikeOfD)).as(table).isEqualTo(1);
            assertThat(by(table, b, hikeOfD)).as(table).isEqualTo(1);
            assertThat(by(table, d, hikeOfA)).as(table).isEqualTo(1);
        }
        assertThat(rows("comment")).isEqualTo(7);
        assertThat(rows("reaction")).isEqualTo(4);
        assertThat(f.read(d, "/hikes/" + hikeOfA + "/comments")).hasSize(2);
        assertThat(f.read(a, "/hikes/" + hikeOfD + "/comments")).hasSize(2);
        assertThat(f.status(a, DELETE, "/blocks/" + b.id(), null)).isLessThan(300);
        assertThat(rows("comment")).isEqualTo(7);
    }

    @Test
    void theBlockedPersonsNextCommentGetsTheSame404AsAnUnknownHike() throws Exception {
        f.status(a, PUT, "/blocks/" + b.id(), null);
        UUID none = UUID.randomUUID();
        String real = f.say(b, hikeOfA, "Again").andReturn().getResponse().getContentAsString();
        String unknown = f.say(b, none, "Again").andReturn().getResponse().getContentAsString();
        assertThat(real.replace(hikeOfA.toString(), "ID")).isEqualTo(unknown.replace(none.toString(), "ID")).contains("404");
        assertThat(by("comment", b, hikeOfA)).isZero();
    }

    @Test
    void deletingAHikeRemovesItsReactionsAndComments() throws Exception {
        PhotoFixtures p = new PhotoFixtures(mvc, json, jdbc, null);
        p.deleteHike(a.token(), hikeOfA, Instant.now());
        assertThat(f.count("select count(*) from comment where target_id = ?", hikeOfA)).isZero();
        assertThat(f.count("select count(*) from reaction where target_id = ?", hikeOfA)).isZero();
        assertThat(rows("comment")).isEqualTo(6);
        assertThat(f.status(b, GET, "/hikes/" + hikeOfA + "/comments", null)).isEqualTo(404);
    }

    @Test
    void accountDeletionRemovesWhatTheyWroteAndWhatWasWrittenOnTheirHikes() throws Exception {
        // A reviewed hike is kept, under "Former member": what was said on it still goes.
        jdbc.update("update hike set review_enjoyment = 5 where id = ?", hikeOfA);
        assertThat(f.status(a, POST, "/me/deletion", Map.of("password", "correct-horse", "removeContributions", false)))
                .isEqualTo(204);
        assertThat(f.count("select count(*) from hike where id = ?", hikeOfA)).isEqualTo(1);
        for (String table : new String[] {"comment", "reaction"}) {
            assertThat(f.count("select count(*) from " + table + " where ? in (user_id, target_user_id)", a.id())).as(table).isZero();
        }
        assertThat(rows("comment")).isEqualTo(4);
        assertThat(rows("reaction")).isEqualTo(2);
        assertThat(f.bodies(b, hikeOfB)).hasSize(2);
    }

    @Test
    void removingContributionsTooTakesThemTheSameWay() throws Exception {
        assertThat(f.status(a, POST, "/me/deletion", Map.of("password", "correct-horse", "removeContributions", true)))
                .isEqualTo(204);
        assertThat(f.count("select count(*) from comment where ? in (user_id, target_user_id)", a.id())).isZero();
        assertThat(rows("comment")).isEqualTo(4);
    }

    @Test
    void claimingAnAccountTakesWhatWasSaidUnderIt() {
        tx.executeWithoutResult(s -> claimed.dropWhatOthersCanReach(a.id(), "New name"));
        assertThat(f.count("select count(*) from comment where ? in (user_id, target_user_id)", a.id())).isZero();
        assertThat(f.count("select count(*) from reaction where ? in (user_id, target_user_id)", a.id())).isZero();
    }

    /** The code names the registrant's club, and their free map where they hike: neither is for the owner to read. */
    @Test
    void claimingAnAccountEndsTheTesterPremiumOfWhoeverRegisteredIt() {
        jdbc.update("insert into tester_code (code, label, max_uses, expires_at, grant_ends_at, created_at)"
                + " values ('ABCDEFGHJK', 'Club', 1, now() + interval '30 days', now() + interval '60 days', now())");
        jdbc.update("insert into tester_code_use (code, user_id, used_at) values ('ABCDEFGHJK', ?, now())", a.id());
        jdbc.update("update app_user set founding_tester = true, free_region_group = 'drakensberg',"
                + " free_region_chosen_at = now() where id = ?", a.id());
        jdbc.update("insert into premium_grant (id, user_id, reason, note, created_at)"
                + " values (gen_random_uuid(), ?, 'TESTER', 'Tester code (Club)', now()),"
                + " (gen_random_uuid(), ?, 'SUPPORT', 'Kept', now())", a.id(), a.id());

        tx.executeWithoutResult(s -> claimed.dropWhatOthersCanReach(a.id(), "New name"));

        assertThat(f.count("select count(*) from tester_code_use where user_id = ?", a.id())).isZero();
        assertThat(f.count("select count(*) from app_user where id = ? and (founding_tester"
                + " or free_region_group is not null or free_region_chosen_at is not null)", a.id())).isZero();
        assertThat(jdbc.queryForList("select note from premium_grant where user_id = ? and revoked_at is null",
                String.class, a.id())).containsExactly("Kept");
        assertThat(f.count("select count(*) from premium_grant where user_id = ? and note like 'Tester%'", a.id())).isZero();
    }
}
