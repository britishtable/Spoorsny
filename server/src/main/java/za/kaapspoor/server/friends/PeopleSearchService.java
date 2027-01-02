package za.kaapspoor.server.friends;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import za.kaapspoor.server.account.AvatarService;
import za.kaapspoor.server.account.DisplayNames;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.Relation;
import za.kaapspoor.server.premium.PremiumService;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Finds people who have allowed it, by the start of any word in their name, accents ignored and a hyphen
 * counted as a space. There is no
 * index: a full scan of app_user is fine for the closed test. Past a few thousand accounts the next step is
 * pg_trgm with a trigram index on lower(unaccent(display_name)).
 * Unaccent comes first: under a C collation lower() leaves "É" as it is, but unaccent makes it a plain "E".
 */
@Service
public class PeopleSearchService {

    static final int MIN_CHARS = 3;
    static final int MAX_RESULTS = 20;
    /** The hyphens a name is typed with: the plain one, and the hyphen, non-breaking hyphen, figure dash and en dash. */
    private static final String HYPHEN_CHARS = "-\u2010\u2011\u2012\u2013";
    private static final Pattern HYPHENS = Pattern.compile("[" + HYPHEN_CHARS + "]+");

    private static final String SELECT = """
            select u.id, u.display_name, u.avatar_id,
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
    private final AvatarService avatars;
    private final PremiumService premium;

    PeopleSearchService(NamedParameterJdbcTemplate jdbc, SearchLimiter limiter, Verification verification,
            AvatarService avatars, PremiumService premium) {
        this.premium = premium;
        this.avatars = avatars;
        this.verification = verification;
        this.jdbc = jdbc;
        this.limiter = limiter;
    }

    public List<Person> search(UUID me, String raw) {
        verification.require(me);
        // A hyphen counts as a space, in what was typed as in the name: "pierre" finds "Jean-Pierre".
        String query = String.join(" ", HYPHENS.matcher(raw).replaceAll(" ").trim().split("\\s+"));
        if (query.codePoints().filter(c -> !Character.isWhitespace(c)).count() < MIN_CHARS) {
            throw new BadRequestException("Type at least 3 characters.");
        }
        limiter.check(me);
        String escaped = query.toLowerCase(Locale.ROOT)
                .replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        String name = words("u.display_name");
        String typed = words("cast(:q as text)");
        // An unverified account is never found: it may not belong to its address's owner yet.
        return jdbc.query(SELECT + " and u.searchable and " + Verification.sql("u")
                        + " and (" + name + " like " + typed + " || '%' escape '\\'"
                        + " or " + name + " like '% ' || " + typed + " || '%' escape '\\')"
                        + " order by mutual desc, u.display_name, u.id limit " + MAX_RESULTS,
                new MapSqlParameterSource("me", me).addValue("q", escaped),
                (rs, i) -> person(me, rs));
    }

    /** SQL: the text in lower case without accents, each run of hyphens made one space. */
    private static String words(String expr) {
        return "regexp_replace(lower(unaccent(" + expr + ")), '[" + HYPHEN_CHARS + "]+', ' ', 'g')";
    }

    /** One person as the caller sees them; empty when they are blocked either way, deleted or hidden. */
    public Optional<Person> person(UUID me, UUID other) {
        return jdbc.query(SELECT + " and u.id = :other",
                new MapSqlParameterSource("me", me).addValue("other", other),
                (rs, i) -> person(me, rs)).stream().findFirst();
    }

    /**
     * Some people as the caller sees them beside something they said, by id; whoever {@link #person} would leave out,
     * the caller included, is absent. As in {@link #reached}, friends in common are always 0.
     */
    public Map<UUID, Person> people(UUID me, Collection<UUID> others) {
        Map<UUID, Person> found = new HashMap<>();
        if (!others.isEmpty()) {
            jdbc.query(SELECT + " and u.id in (:others)",
                    new MapSqlParameterSource("me", me).addValue("others", others),
                    rs -> {
                        Person p = alone(person(me, rs));
                        found.put(p.id(), p);
                    });
        }
        return found;
    }

    /**
     * The same person as reached from something of theirs (a hike shared with everyone, say) rather than
     * from a list of people to choose from. They may not have chosen to be found, so who they know is left out:
     * friends in common are always 0.
     */
    public Optional<Person> reached(UUID me, UUID other) {
        return person(me, other).map(PeopleSearchService::alone);
    }

    /**
     * The same people, each supporter with their badge. Only for a profile, the list of friends and the comments:
     * nowhere else says who is one.
     */
    public List<Person> withBadges(Collection<Person> shown) {
        Set<UUID> supporters = premium.supporters(shown.stream().map(Person::id).toList());
        return shown.stream().map(p -> supporters.contains(p.id()) ? p.asSupporter() : p).toList();
    }

    /** Without the number of friends in common. */
    private static Person alone(Person p) {
        return new Person(p.id(), p.displayName(), p.initials(), 0, p.relation(), p.avatarUrl());
    }

    /** The caller as a person, for what is their own: {@link #person} never returns the caller. */
    public Person self(UUID me) {
        return jdbc.queryForObject("select display_name from app_user where id = :me",
                new MapSqlParameterSource("me", me), (rs, i) -> {
                    String name = rs.getString("display_name");
                    return new Person(me, name, DisplayNames.initials(name), 0, Relation.NONE,
                            avatars.ownUrl(me));
                });
    }

    private Person person(UUID me, java.sql.ResultSet rs) throws java.sql.SQLException {
        String name = rs.getString("display_name");
        UUID id = rs.getObject("id", UUID.class);
        return new Person(id, name, DisplayNames.initials(name), rs.getInt("mutual"),
                Relation.valueOf(rs.getString("relation")), avatars.url(me, id, rs.getObject("avatar_id", UUID.class)));
    }
}
