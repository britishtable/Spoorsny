package za.kaapspoor.server.friends;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.hike.Visibility;

@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class RelationsTest {

    @Autowired Relations relations;
    @Autowired JdbcTemplate jdbc;

    private UUID a;
    private UUID b;

    @BeforeEach
    void setUp() {
        TestData.wipe(jdbc);
        a = user("a");
        b = user("b");
    }

    private UUID user(String name) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at) values (?, ?, ?, now())",
                id, name + "@example.com", name);
        return id;
    }

    private int count(String table) {
        return jdbc.queryForObject("select count(*) from " + table, Integer.class);
    }

    @Test
    void ownerAlwaysSeesOwn() {
        assertThat(relations.canSee(a, a, Visibility.PRIVATE, false)).isTrue();
    }

    @Test
    void unfinishedIsOwnerOnly() {
        assertThat(relations.canSee(b, a, Visibility.PUBLIC, false)).isFalse();
    }

    @Test
    void publicIsSeenByStrangerAndSignedOut() {
        assertThat(relations.canSee(b, a, Visibility.PUBLIC, true)).isTrue();
        assertThat(relations.canSee(null, a, Visibility.PUBLIC, true)).isTrue();
    }

    @Test
    void friendsOnlyWhenFriends() {
        assertThat(relations.canSee(b, a, Visibility.FRIENDS, true)).isFalse();
        assertThat(relations.canSee(null, a, Visibility.FRIENDS, true)).isFalse();
        relations.befriend(a, b);
        assertThat(relations.canSee(b, a, Visibility.FRIENDS, true)).isTrue();
        assertThat(relations.canSee(a, b, Visibility.FRIENDS, true)).isTrue();
        assertThat(relations.areFriends(b, a)).isTrue();
        assertThat(relations.areFriends(a, b)).isTrue();
    }

    @Test
    void privateIsOwnerOnlyEvenForFriends() {
        relations.befriend(b, a);
        assertThat(relations.canSee(b, a, Visibility.PRIVATE, true)).isFalse();
    }

    @Test
    void blockBeatsEverything() {
        relations.befriend(a, b);
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", a, b);
        assertThat(relations.areFriends(a, b)).isTrue();
        assertThat(relations.blockedEitherWay(a, b)).isTrue();
        assertThat(relations.blockedEitherWay(b, a)).isTrue();
        assertThat(relations.canSee(b, a, Visibility.PUBLIC, true)).isFalse();
        assertThat(relations.canSee(b, a, Visibility.FRIENDS, true)).isFalse();
        assertThat(relations.canSee(a, b, Visibility.PUBLIC, true)).isFalse();
    }

    @Test
    void blockRowAloneDoesNotMakeFriends() {
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", b, a);
        assertThat(relations.areFriends(a, b)).isFalse();
    }

    @Test
    void befriendTwiceIsOneRow() {
        relations.befriend(a, b);
        relations.befriend(b, a);
        assertThat(count("friendship")).isEqualTo(1);
    }

    @Test
    void befriendClearsRequestsBothWays() {
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, now())",
                UUID.randomUUID(), a, b);
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, now())",
                UUID.randomUUID(), b, a);
        relations.befriend(a, b);
        assertThat(count("friend_request")).isZero();
        assertThat(count("friendship")).isEqualTo(1);
    }

    @Test
    void lockPairWorksInEitherOrder() {
        relations.lockPair(a, b);
        relations.lockPair(b, a);
    }

    @Test
    void blockedSqlNamesTheBoundViewer() {
        assertThat(Relations.blockedSql("h.user_id")).contains(":me").contains("h.user_id");
    }
}
