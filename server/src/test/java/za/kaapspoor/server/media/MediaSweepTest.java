package za.kaapspoor.server.media;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig.InMemoryMediaStore;

@SpringBootTest
@Import({TestcontainersConfig.class, TestClockConfig.class, InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
class MediaSweepTest {

    @Autowired MediaSweep sweep;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired InMemoryMediaStore store;

    private UUID user;

    @BeforeEach
    void setUp() {
        clock.reset();
        wipe();
        user = UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, display_name, created_at) values (?, 'sweep@example.com',"
                + " 'Sweep', now())", user);
    }

    @AfterEach
    void wipe() {
        store.failing = false;
        jdbc.update("delete from track");
        jdbc.update("delete from app_user where email = 'sweep@example.com'");
        store.keys().forEach(store::delete);
    }

    private String key(UUID id) {
        return "tracks/" + user + "/" + id + ".json.gz";
    }

    private UUID track(boolean tombstone) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into track (id, user_id, name, source, added_at, distance_m, file_bytes,"
                + " client_updated_at, deleted_at, revision, received_at)"
                + " values (?, ?, 'Walk', 'RECORDED', now(), 100, 10, now(), ?, 1, now())",
                id, user, tombstone ? java.sql.Timestamp.from(Instant.now()) : null);
        return id;
    }

    private Instant ago(Duration d) {
        return clock.instant().minus(d);
    }

    @Test
    void sweepKeepsLiveAndFreshObjects() {
        UUID live = track(false);
        store.put(key(live), 10, ago(Duration.ofDays(30)));
        String fresh = "tracks/" + user + "/" + UUID.randomUUID() + ".json.gz";
        store.put(fresh, 10, ago(Duration.ofHours(2)));

        assertThat(sweep.sweep()).isZero();
        assertThat(store.keys()).containsExactlyInAnyOrder(key(live), fresh);
    }

    @Test
    void sweepRemovesOldOrphansAndTombstones() {
        UUID live = track(false);
        store.put(key(live), 10, ago(Duration.ofDays(30)));
        String orphan = "tracks/" + user + "/" + UUID.randomUUID() + ".json.gz";
        store.put(orphan, 10, ago(Duration.ofHours(25)));
        UUID dead = track(true);
        store.put(key(dead), 10, ago(Duration.ofHours(25)));

        assertThat(sweep.sweep()).isEqualTo(2);
        assertThat(store.keys()).containsExactly(key(live));
    }

    @Test
    void sweepRemovesOldUnparseableKeysButKeepsFreshOnes() {
        store.put("tracks/stray.txt", 10, ago(Duration.ofHours(30)));
        store.put("tracks/other.txt", 10, ago(Duration.ofHours(1)));

        assertThat(sweep.sweep()).isEqualTo(1);
        assertThat(store.keys()).containsExactly("tracks/other.txt");
    }

    @Test
    void anotherUsersIdDoesNotKeepAnObjectAlive() {
        UUID live = track(false);
        String wrongOwner = "tracks/" + UUID.randomUUID() + "/" + live + ".json.gz";
        store.put(wrongOwner, 10, ago(Duration.ofHours(30)));

        assertThat(sweep.sweep()).isEqualTo(1);
    }

    @Test
    void aTrackSavedAfterTheLiveSetWasReadKeepsItsFile() {
        // The record lands between reading the live set and deleting: the sweep looks again first.
        UUID late = track(false);
        store.put(key(late), 10, ago(Duration.ofDays(2)));

        assertThat(sweep.sweep(java.util.Set.of())).isZero();
        assertThat(store.keys()).containsExactly(key(late));
    }
}
