package za.kaapspoor.server.social;

import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

/** How much was said on each of some hikes, as one reader sees it. The caller has established that they may see them all. */
@Component
public class SocialCounts {

    public record Counts(int reactions, int comments, boolean reacted) {
        public static final Counts NONE = new Counts(0, 0, false);
    }

    private static final String SQL = "select s.target_id, count(*) filter (where s.reaction) as reactions,"
            + " count(*) filter (where not s.reaction) as comments,"
            + " coalesce(bool_or(s.user_id = :me) filter (where s.reaction), false) as reacted from ("
            + "select r.target_id, r.user_id, true as reaction from reaction r"
            + " where r.target_type = 'HIKE' and r.target_id in (:hikes)"
            + " union all select c.target_id, c.user_id, false from comment c"
            + " where c.target_type = 'HIKE' and c.target_id in (:hikes) and " + SocialSql.commentShown("c")
            + ") s join app_user u on u.id = s.user_id where " + SocialSql.authorShown("u") + " group by s.target_id";

    private final NamedParameterJdbcTemplate named;

    SocialCounts(NamedParameterJdbcTemplate named) {
        this.named = named;
    }

    /** By hike id; a hike nothing was said on is absent. */
    public Map<UUID, Counts> of(UUID me, Collection<UUID> hikes) {
        Map<UUID, Counts> out = new HashMap<>();
        if (!hikes.isEmpty()) {
            named.query(SQL, new MapSqlParameterSource("me", me).addValue("hikes", hikes), rs -> {
                out.put(rs.getObject("target_id", UUID.class),
                        new Counts(rs.getInt("reactions"), rs.getInt("comments"), rs.getBoolean("reacted")));
            });
        }
        return out;
    }
}
