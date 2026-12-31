package za.kaapspoor.server;

import org.flywaydb.core.Flyway;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;

/** A database of its own that stands at an older version, for a test to fill as production's was and then migrate on. */
public final class OldDatabase implements AutoCloseable {

    private final JdbcTemplate main;
    private final String name;
    private final DriverManagerDataSource source;
    public final JdbcTemplate jdbc;

    /** @param main the test's usual database, in the same container */
    public OldDatabase(PostgreSQLContainer<?> postgres, JdbcTemplate main, String version) {
        this.main = main;
        this.name = "stands_at_v" + version;
        main.execute("drop database if exists " + name);
        main.execute("create database " + name);
        this.source = DataSourceBuilder.create().url(postgres.getJdbcUrl().replace("/" + postgres.getDatabaseName(), "/" + name))
                .username(postgres.getUsername()).password(postgres.getPassword()).type(DriverManagerDataSource.class).build();
        this.jdbc = new JdbcTemplate(source);
        migrate(version);
    }

    public void migrate(String version) {
        Flyway.configure().dataSource(source).target(version).load().migrate();
    }

    @Override
    public void close() {
        main.execute("drop database " + name);
    }
}
