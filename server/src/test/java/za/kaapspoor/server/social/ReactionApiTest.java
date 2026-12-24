package za.kaapspoor.server.social;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpMethod.DELETE;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.PUT;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.social.SocialFixtures.Hiker;

/** "Well done": A owns the hike, B and D are A's friends, C is a stranger. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class})
@ActiveProfiles("test")
class ReactionApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    SocialFixtures f;
    Hiker a;
    Hiker b;
    Hiker c;
    Hiker d;
    UUID hike;

    @BeforeEach
    void setUp() throws Exception {
        clock.reset();
        TestData.wipe(jdbc);
        f = new SocialFixtures(mvc, json, jdbc);
        a = f.hiker("Anna Owner");
        b = f.hiker("Ben Friend");
        c = f.hiker("Cara Stranger");
        d = f.hiker("Dan Friend");
        f.share.befriend(a.id(), b.id());
        f.share.befriend(a.id(), d.id());
        hike = f.share.hike(a.id(), "FRIENDS", null);
    }

    @AfterEach
    void tidy() {
        TestData.wipe(jdbc);
    }

    private JsonNode reactions(Hiker who) throws Exception {
        return f.read(who, "/hikes/" + hike + "/reactions");
    }

    private int rows() {
        return f.count("select count(*) from reaction");
    }

    @Test
    void aFriendSaysWellDoneAndItCounts() throws Exception {
        assertThat(f.react(b, hike)).isEqualTo(204);
        JsonNode r = reactions(a);
        assertThat(r.get("count").asInt()).isEqualTo(1);
        assertThat(r.get("mine").asBoolean()).isFalse();
        assertThat(r.get("people").get(0).get("displayName").asText()).isEqualTo("Ben Friend");
        assertThat(r.get("people").get(0).get("relation").asText()).isEqualTo("FRIEND");
    }

    @Test
    void twiceIsOneRow() throws Exception {
        f.react(b, hike);
        assertThat(f.react(b, hike)).isEqualTo(204);
        assertThat(rows()).isEqualTo(1);
    }

    @Test
    void takingItBackRemovesIt() throws Exception {
        f.react(b, hike);
        for (int i = 0; i < 2; i++) {
            assertThat(f.status(b, DELETE, "/hikes/" + hike + "/reaction", null)).isEqualTo(204);
            assertThat(rows()).isZero();
        }
    }

    @Test
    void aStrangerOnAnEveryoneHikeIs403AndIsNotToldWhoSaidIt() throws Exception {
        jdbc.update("update hike set visibility = 'PUBLIC' where id = ?", hike);
        f.react(b, hike);
        f.call(c, PUT, "/hikes/" + hike + "/reaction").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("Only friends can do that."));
        f.call(c, GET, "/hikes/" + hike + "/reactions").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("Only friends can do that."));
        assertThat(rows()).isEqualTo(1);
    }

    @Test
    void theOwnerIs400() throws Exception {
        f.call(a, PUT, "/hikes/" + hike + "/reaction").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("You can't say well done on your own hike."));
        assertThat(rows()).isZero();
    }

    @Test
    void anUnverifiedFriendIs403WhateverTheHike() throws Exception {
        f.unverify(b);
        String real = f.call(b, PUT, "/hikes/" + hike + "/reaction").andExpect(status().isForbidden())
                .andReturn().getResponse().getContentAsString().replace(hike.toString(), "ID");
        UUID none = UUID.randomUUID();
        String unknown = f.call(b, PUT, "/hikes/" + none + "/reaction").andExpect(status().isForbidden())
                .andReturn().getResponse().getContentAsString().replace(none.toString(), "ID");
        assertThat(real).isEqualTo(unknown).contains("Verify your email address first");
        f.call(b, GET, "/hikes/" + hike + "/reactions").andExpect(status().isForbidden());
        assertThat(rows()).isZero();
    }

    @Test
    void anUnfinishedOrDeletedOrHiddenOrPrivateHikeIs404() throws Exception {
        f.react(d, hike);
        for (String change : new String[] {"finished_at = null", "deleted_at = now()", "hidden_at = now()",
                "visibility = 'PRIVATE'"}) {
            jdbc.update("update hike set " + change + " where id = ?", hike);
            assertThat(f.react(b, hike)).as(change).isEqualTo(404);
            assertThat(f.status(b, GET, "/hikes/" + hike + "/reactions", null)).as(change).isEqualTo(404);
            assertThat(f.status(b, DELETE, "/hikes/" + hike + "/reaction", null)).as(change).isEqualTo(404);
            jdbc.update("update hike set finished_at = now(), deleted_at = null, hidden_at = null, visibility = 'FRIENDS'"
                    + " where id = ?", hike);
        }
        assertThat(rows()).isEqualTo(1);
    }

    @Test
    void concurrentReactionsMakeOneRow() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 20; round++) {
                jdbc.update("delete from reaction");
                CountDownLatch go = new CountDownLatch(1);
                Future<Integer> one = pool.submit(() -> { go.await(); return f.react(b, hike); });
                Future<Integer> two = pool.submit(() -> { go.await(); return f.react(b, hike); });
                go.countDown();
                assertThat(one.get()).isEqualTo(204);
                assertThat(two.get()).isEqualTo(204);
                assertThat(rows()).isEqualTo(1);
            }
        } finally {
            pool.shutdown();
        }
    }

    @Test
    void theListLeavesOutPeopleBlockedWithTheReaderAndHiddenAccounts() throws Exception {
        f.react(d, hike);
        f.share.block(d.id(), b.id());
        assertThat(reactions(b).get("count").asInt()).isZero();
        assertThat(reactions(b).get("people").size()).isZero();
        assertThat(reactions(a).get("count").asInt()).isEqualTo(1);
        jdbc.update("update app_user set hidden_at = now() where id = ?", d.id());
        assertThat(reactions(a).get("count").asInt()).isZero();
    }

    @Test
    void mineIsTrueOnlyForTheReadersOwnAndTheReaderIsNotAmongThePeople() throws Exception {
        f.react(b, hike);
        f.react(d, hike);
        JsonNode forB = reactions(b);
        assertThat(forB.get("mine").asBoolean()).isTrue();
        assertThat(forB.get("count").asInt()).isEqualTo(2);
        assertThat(forB.get("people")).hasSize(1);
        assertThat(forB.get("people").get(0).get("displayName").asText()).isEqualTo("Dan Friend");
        assertThat(reactions(a).get("mine").asBoolean()).isFalse();
    }

    @Test
    void theReadersFriendsComeFirstThenByName() throws Exception {
        Hiker z = f.hiker("Zola Mutual");
        f.share.befriend(a.id(), z.id());
        f.share.befriend(b.id(), z.id());
        f.react(z, hike);
        f.react(d, hike);
        assertThat(reactions(b).get("people").findValuesAsText("displayName")).containsExactly("Zola Mutual", "Dan Friend");
    }

    @Test
    void signedOutIs401() throws Exception {
        assertThat(f.status(null, PUT, "/hikes/" + hike + "/reaction", null)).isEqualTo(401);
        assertThat(f.status(null, GET, "/hikes/" + hike + "/reactions", null)).isEqualTo(401);
    }
}
