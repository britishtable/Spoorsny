package za.kaapspoor.server.hike;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;

@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class HikeAccessTest {

    @Autowired HikeAccess access;
    @Autowired JdbcTemplate jdbc;
    @Autowired NamedParameterJdbcTemplate named;

    ShareFixtures f;
    UUID owner;
    UUID friend;
    UUID stranger;

    @BeforeEach
    void setUp() {
        TestData.wipe(jdbc);
        f = new ShareFixtures(jdbc);
        owner = f.user("Owner");
        friend = f.user("Friend");
        stranger = f.user("Stranger");
        f.befriend(owner, friend);
    }

    private UUID hike(String visibility) {
        return f.hike(owner, visibility, null);
    }

    /** The answer the list rule gives for the same question. */
    private boolean listed(UUID viewer, UUID hikeId) {
        List<UUID> ids = named.queryForList("select h.id from hike h join app_user u on u.id = h.user_id where h.id = :id and "
                + HikeAccess.visibleSql(), new MapSqlParameterSource("me", viewer).addValue("id", hikeId), UUID.class);
        return !ids.isEmpty();
    }

    @Test
    void ownerSeesOwnAlways() {
        for (String v : new String[] {"PRIVATE", "FRIENDS", "PUBLIC"}) {
            assertThat(access.canView(owner, hike(v))).isTrue();
        }
        assertThat(access.canView(owner, f.hike(owner, "PRIVATE", null, null))).isTrue();
    }

    @Test
    void friendSeesFriendsAndEveryone() {
        assertThat(access.canView(friend, hike("FRIENDS"))).isTrue();
        assertThat(access.canView(friend, hike("PUBLIC"))).isTrue();
    }

    @Test
    void strangerSeesEveryoneOnly() {
        assertThat(access.canView(stranger, hike("PUBLIC"))).isTrue();
        assertThat(access.canView(stranger, hike("FRIENDS"))).isFalse();
    }

    @Test
    void nobodySeesJustMe() {
        UUID id = hike("PRIVATE");
        assertThat(access.canView(friend, id)).isFalse();
        assertThat(access.canView(stranger, id)).isFalse();
    }

    @Test
    void unfinishedIsOwnerOnly() {
        UUID id = f.hike(owner, "PUBLIC", null, null);
        assertThat(access.canView(friend, id)).isFalse();
        assertThat(access.canView(stranger, id)).isFalse();
        assertThat(access.canView(owner, id)).isTrue();
    }

    @Test
    void deletedIsNeverSeen() {
        UUID id = hike("PUBLIC");
        jdbc.update("update hike set deleted_at = now() where id = ?", id);
        assertThat(access.canView(owner, id)).isFalse();
        assertThat(access.canView(friend, id)).isFalse();
        assertThat(access.canView(stranger, id)).isFalse();
    }

    @Test
    void hiddenHikeIsOwnerOnly() {
        UUID id = hike("PUBLIC");
        jdbc.update("update hike set hidden_at = now() where id = ?", id);
        assertThat(access.canView(owner, id)).isTrue();
        assertThat(access.canView(friend, id)).isFalse();
        assertThat(access.canView(stranger, id)).isFalse();
    }

    @Test
    void hiddenOwnerIsNeverSeen() {
        UUID id = hike("PUBLIC");
        jdbc.update("update app_user set hidden_at = now() where id = ?", owner);
        assertThat(access.canView(friend, id)).isFalse();
        assertThat(access.canView(stranger, id)).isFalse();
    }

    @Test
    void blockByTheOwnerHidesIt() {
        UUID id = hike("PUBLIC");
        f.block(owner, friend);
        assertThat(access.canView(friend, id)).isFalse();
    }

    @Test
    void blockByTheViewerHidesIt() {
        UUID id = hike("PUBLIC");
        f.block(friend, owner);
        assertThat(access.canView(friend, id)).isFalse();
    }

    @Test
    void signedOutViewerSeesNothing() {
        assertThat(access.canView(null, hike("PUBLIC"))).isFalse();
    }

    @Test
    void anUnknownHikeIsNotSeen() {
        assertThat(access.canView(owner, UUID.randomUUID())).isFalse();
    }

    @Test
    void visibleSqlAgreesWithCanView() {
        UUID pub = hike("PUBLIC");
        UUID friends = hike("FRIENDS");
        UUID justMe = hike("PRIVATE");
        UUID unfinished = f.hike(owner, "PUBLIC", null, null);
        UUID deleted = hike("PUBLIC");
        jdbc.update("update hike set deleted_at = now() where id = ?", deleted);
        UUID hidden = hike("PUBLIC");
        jdbc.update("update hike set hidden_at = now() where id = ?", hidden);
        UUID[] hikes = {pub, friends, justMe, unfinished, deleted, hidden};
        UUID[] viewers = {owner, friend, stranger, null};

        compare(hikes, viewers, "as made");
        assertThat(listed(friend, friends)).isTrue();
        assertThat(listed(stranger, pub)).isTrue();
        assertThat(listed(null, pub)).isFalse();

        f.block(owner, friend);
        compare(hikes, viewers, "the owner blocked the friend");
        assertThat(listed(friend, pub)).isFalse();
        jdbc.update("delete from user_block");

        f.block(stranger, owner);
        compare(hikes, viewers, "the stranger blocked the owner");
        assertThat(listed(stranger, pub)).isFalse();
        jdbc.update("delete from user_block");

        jdbc.update("update app_user set hidden_at = now() where id = ?", owner);
        compare(hikes, viewers, "the owner is hidden");
        assertThat(listed(friend, pub)).isFalse();
        assertThat(listed(owner, justMe)).isTrue();
    }

    private void compare(UUID[] hikes, UUID[] viewers, String when) {
        for (UUID hike : hikes) {
            for (UUID viewer : viewers) {
                assertThat(listed(viewer, hike)).as("%s: viewer %s, hike %s", when, viewer, hike)
                        .isEqualTo(access.canView(viewer, hike));
            }
        }
    }
}
