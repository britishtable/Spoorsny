package za.kaapspoor.server.landmark;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Fills the landmark table from the site's data/landmark-index.json: the landmarks a hiker can tick.
 * A landmark that leaves the list is retired, never deleted, because people's visits point at it.
 */
@Component
public class LandmarkIndexLoader implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(LandmarkIndexLoader.class);

    public record LoadResult(int upserted, int retired) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Entry(String id, String region, String name, String kind, Double lon, Double lat) {}

    private static final String UPSERT = """
            insert into landmark (id, region, name, kind, location, retired_at, updated_at)
            values (?, ?, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, null, now())
            on conflict (id) do update set
                region = excluded.region,
                name = excluded.name,
                kind = excluded.kind,
                location = excluded.location,
                retired_at = null,
                updated_at = now()
            """;

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final TransactionTemplate tx;
    private final String indexPath;

    public LandmarkIndexLoader(
            JdbcTemplate jdbc,
            ObjectMapper mapper,
            PlatformTransactionManager txManager,
            @Value("${kaapspoor.landmark-index:}") String indexPath) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.tx = new TransactionTemplate(txManager);
        this.indexPath = indexPath;
    }

    @Override
    public void run(ApplicationArguments args) throws IOException {
        if (!indexPath.isBlank()) {
            LoadResult result = load(Path.of(indexPath));
            log.info("Landmark index {}: {} landmarks, {} retired", indexPath, result.upserted(), result.retired());
        }
    }

    public LoadResult load(Path indexJson) throws IOException {
        List<Entry> entries = mapper.readValue(
                indexJson.toFile(),
                mapper.getTypeFactory().constructCollectionType(List.class, Entry.class));
        if (entries.isEmpty()) {
            // An empty or truncated index would retire every landmark; refuse rather than do that.
            throw new IllegalStateException("Landmark index " + indexJson + " has no entries; refusing to load it");
        }
        for (Entry e : entries) {
            if (e.id() == null || e.region() == null || e.name() == null || e.kind() == null
                    || e.lon() == null || e.lat() == null) {
                throw new IllegalStateException("Landmark index " + indexJson + " has an incomplete entry: " + e.id());
            }
        }
        // run() calls this on `this`, bypassing any proxy, so the transaction is explicit.
        return tx.execute(status -> upsertAndRetire(entries));
    }

    private LoadResult upsertAndRetire(List<Entry> entries) {
        for (Entry e : entries) {
            jdbc.update(UPSERT, e.id(), e.region(), e.name(), e.kind(), e.lon(), e.lat());
        }
        String[] ids = entries.stream().map(Entry::id).toArray(String[]::new);
        int retired = jdbc.update(con -> {
            var ps = con.prepareStatement(
                    "update landmark set retired_at = now(), updated_at = now()"
                            + " where retired_at is null and not (id = any (?))");
            ps.setArray(1, con.createArrayOf("text", ids));
            return ps;
        });
        return new LoadResult(entries.size(), retired);
    }
}
