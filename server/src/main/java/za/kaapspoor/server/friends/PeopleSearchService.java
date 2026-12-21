package za.kaapspoor.server.friends;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import za.kaapspoor.server.account.DisplayNames;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.Relation;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Finds people who have allowed it, by the start of any word in their name, accents ignored. There is no
 * index: a full scan of app_user is fine for the closed test. Past a few thousand accounts the next step is
 * pg_trgm with a trigram index on lower(unaccent(display_name)).
 * Unaccent comes first: under a C collation lower() leaves "É" as it is, but unaccent makes it a plain "E".
 */
@Service
public class PeopleSearchService {

    static final int MIN_CHARS = 3;
    static final int MAX_RESULTS = 20;

    private static final String SELECT = """
            select u.id, u.display_name,
              (select count(*) from (
                  select case when f.user_a = u.id then f.user_b else f.user_a end as m
                  from friendship f where u.id in (f.user_a, f.user_b)) o
                where o.m in (
                  select case when g.user_a = :me then g.user_b else g.user_a end
                  from friendship g where :me in (g.user_a, g.user_b))
                and not %s) as mutual,
              case
                when exists (select 1 from friendship f where f.user_a = least(:me, u.id) and f.user_b = greatest(:me, u.id))
                  then 'FRIEND'
                when exists (select 1 from friend_request r
                             where r.from_user = :me and r.to_user = u.id and r.cancelled_at is null)
                  then 'REQUEST_SENT'
                when exists (select 1 from friend_request r
                             where r.from_user = u.id and r.to_user = :me and r.declined_at is null)
                  then 'REQUEST_RECEIVED'
                else 'NONE'
              end as relation
            from app_user u
            where u.deleted_at is null and u.hidden_at is null and u.id <> :me
              and not %s
            """.formatted(Relations.blockedSql("o.m"), Relations.blockedSql("u.id"));

    private final NamedParameterJdbcTemplate jdbc;
    private final SearchLimiter limiter;
    private final Verification verification;

    PeopleSearchService(NamedParameterJdbcTemplate jdbc, SearchLimiter limiter, Verification verification) {
        this.verification = verification;
        this.jdbc = jdbc;
        this.limiter = limiter;
    }

    public List<Person> search(UUID me, String raw) {
        verification.require(me);
        String query = String.join(" ", raw.trim().split("\\s+"));
        if (query.codePoints().filter(c -> !Character.isWhitespace(c)).count() < MIN_CHARS) {
            throw new BadRequestException("Type at least 3 characters.");
        }
        limiter.check(me);
        String escaped = query.toLowerCase(Locale.ROOT)
                .replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        // An unverified account is never found: it may not belong to its address's owner yet.
        return jdbc.query(SELECT + " and u.searchable and " + Verification.sql("u") + """

                  and (lower(unaccent(u.display_name)) like lower(unaccent(cast(:q as text))) || '%' escape '\\'
                    or lower(unaccent(u.display_name)) like '% ' || lower(unaccent(cast(:q as text))) || '%' escape '\\')
                order by mutual desc, u.display_name, u.id
                limit\s""" + MAX_RESULTS,
                new MapSqlParameterSource("me", me).addValue("q", escaped),
                (rs, i) -> person(rs));
    }

    /** One person as the caller sees them; empty when they are blocked either way, deleted or hidden. */
    public Optional<Person> person(UUID me, UUID other) {
        return jdbc.query(SELECT + " and u.id = :other",
                new MapSqlParameterSource("me", me).addValue("other", other),
                (rs, i) -> person(rs)).stream().findFirst();
    }

    private static Person person(java.sql.ResultSet rs) throws java.sql.SQLException {
        String name = rs.getString("display_name");
        return new Person(rs.getObject("id", UUID.class), name, DisplayNames.initials(name),
                rs.getInt("mutual"), Relation.valueOf(rs.getString("relation")));
    }
}
