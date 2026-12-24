package za.kaapspoor.server.landmark;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;

@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class LandmarkIndexLoaderTest {

    @Autowired LandmarkIndexLoader loader;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper mapper;
    @Autowired PlatformTransactionManager txManager;
    @TempDir Path dir;

    private static final String HUT =
            "{\"id\":\"hex-river/thomas-hut\",\"region\":\"hex-river\",\"name\":\"Thomas Hut\",\"kind\":\"hut\",\"lon\":19.40529,\"lat\":-33.54942}";
    private static final String PEAK =
            "{\"id\":\"hex-river/milner-peak\",\"region\":\"hex-river\",\"name\":\"Milner Peak\",\"kind\":\"peak\",\"lon\":19.45,\"lat\":-33.47}";

    private Path index(String name, String... entries) throws Exception {
        return Files.writeString(dir.resolve(name), "[" + String.join(",", entries) + "]");
    }

    @BeforeEach
    void clean() {
        TestData.wipe(jdbc);
    }

    @Test
    void loadsEveryEntryWithItsPosition() throws Exception {
        var result = loader.load(index("both.json", HUT, PEAK));

        assertThat(result.upserted()).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from landmark", Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject(
                "select ST_Y(location::geometry) from landmark where id = 'hex-river/thomas-hut'", Double.class))
                .isEqualTo(-33.54942);
        assertThat(jdbc.queryForObject(
                "select ST_X(location::geometry) from landmark where id = 'hex-river/thomas-hut'", Double.class))
                .isEqualTo(19.40529);
        assertThat(jdbc.queryForMap("select region, name, kind from landmark where id = 'hex-river/milner-peak'"))
                .containsEntry("region", "hex-river").containsEntry("name", "Milner Peak").containsEntry("kind", "peak");
    }

    @Test
    void aMissingIdIsRetiredNotDeleted() throws Exception {
        loader.load(index("both.json", HUT, PEAK));
        UUID user = UUID.randomUUID();
        jdbc.update("insert into app_user (id, display_name, role, created_at) values (?, 'A', 'USER', now())", user);
        jdbc.update("""
                insert into visit (id, user_id, landmark_id, visibility, client_updated_at, revision, received_at)
                values (?, ?, 'hex-river/milner-peak', 'PRIVATE', now(), 1, now())""", UUID.randomUUID(), user);

        var result = loader.load(index("hut.json", HUT));

        assertThat(result.retired()).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from landmark", Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject(
                "select retired_at is not null from landmark where id = 'hex-river/milner-peak'", Boolean.class)).isTrue();
        assertThat(jdbc.queryForObject(
                "select retired_at is null from landmark where id = 'hex-river/thomas-hut'", Boolean.class)).isTrue();
        // The visit that points at the retired landmark is still there.
        assertThat(jdbc.queryForObject(
                "select count(*) from visit where landmark_id = 'hex-river/milner-peak'", Integer.class)).isEqualTo(1);
    }

    @Test
    void aReturningIdIsUnretired() throws Exception {
        loader.load(index("both.json", HUT, PEAK));
        loader.load(index("hut.json", HUT));
        loader.load(index("both.json", HUT, PEAK));

        assertThat(jdbc.queryForObject(
                "select count(*) from landmark where retired_at is null", Integer.class)).isEqualTo(2);
    }

    @Test
    void aRenameKeepsTheIdAndTakesTheNewName() throws Exception {
        loader.load(index("hut.json", HUT));
        loader.load(index("renamed.json",
                HUT.replace("\"name\":\"Thomas Hut\"", "\"name\":\"Thomas Memorial Hut\"").replace("-33.54942", "-33.55")));

        assertThat(jdbc.queryForObject("select count(*) from landmark", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "select name from landmark where id = 'hex-river/thomas-hut'", String.class)).isEqualTo("Thomas Memorial Hut");
        assertThat(jdbc.queryForObject(
                "select ST_Y(location::geometry) from landmark where id = 'hex-river/thomas-hut'", Double.class))
                .isEqualTo(-33.55);
    }

    @Test
    void anEmptyIndexIsRefused() throws Exception {
        loader.load(index("both.json", HUT, PEAK));

        assertThatThrownBy(() -> loader.load(index("empty.json")))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("no entries");

        assertThat(jdbc.queryForObject(
                "select count(*) from landmark where retired_at is null", Integer.class)).isEqualTo(2);
    }

    @Test
    void blankSettingLoadsNothing() throws Exception {
        // Built directly, as the runner is.
        new LandmarkIndexLoader(jdbc, mapper, txManager, "").run(null);

        assertThat(jdbc.queryForObject("select count(*) from landmark", Integer.class)).isZero();
    }

    @Test
    void theStartupRunLoadsTheFileItIsPointedAt() throws Exception {
        new LandmarkIndexLoader(jdbc, mapper, txManager, index("hut.json", HUT).toString()).run(null);

        assertThat(jdbc.queryForObject("select count(*) from landmark", Integer.class)).isEqualTo(1);
    }

    @Test
    void anEntryWithoutAPositionFailsTheWholeLoad() throws Exception {
        Path bad = Files.writeString(dir.resolve("bad.json"),
                "[" + HUT + ",{\"id\":\"hex-river/nowhere\",\"region\":\"hex-river\",\"name\":\"Nowhere\",\"kind\":\"hut\"}]");

        assertThatThrownBy(() -> loader.load(bad)).isInstanceOf(Exception.class);

        assertThat(jdbc.queryForObject("select count(*) from landmark", Integer.class)).isZero();
    }
}
