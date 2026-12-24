package za.kaapspoor.server.social;

import java.time.Clock;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.Relation;
import za.kaapspoor.server.friends.PeopleSearchService;
import za.kaapspoor.server.social.SocialAccess.Target;
import za.kaapspoor.server.social.SocialDtos.Reactions;
import za.kaapspoor.server.social.SocialDtos.TargetType;
import za.kaapspoor.server.web.BadRequestException;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

/** "Well done", once per person per hike. */
@Service
public class ReactionService {

    static final String NOT_YOUR_OWN = "You can't say well done on your own hike.";
    static final String TOO_MANY = "That's a lot of reactions. Try again in a while.";
    static final int MAX_PEOPLE = 50;

    private final NamedParameterJdbcTemplate named;
    private final SocialAccess access;
    private final PeopleSearchService people;
    private final RateLimits limits;
    private final Clock clock;

    ReactionService(NamedParameterJdbcTemplate named, SocialAccess access, PeopleSearchService people,
            RateLimits limits, Clock clock) {
        this.named = named;
        this.access = access;
        this.people = people;
        this.limits = limits;
        this.clock = clock;
    }

    @Transactional
    public void add(UUID me, TargetType type, UUID id) {
        Target t = access.lockReadable(me, type, id);
        if (me.equals(t.owner())) {
            throw new BadRequestException(NOT_YOUR_OWN);
        }
        access.requireFriendOrOwner(me, t);
        limits.hit(Limit.REACTION_ACCOUNT, me.toString(), TOO_MANY);
        named.update("insert into reaction (id, user_id, target_type, target_id, target_user_id, kind, created_at)"
                        + " values (:newId, :me, :type, :id, :owner, 'WELL_DONE', :now) on conflict do nothing",
                of(me, t).addValue("newId", UUID.randomUUID()).addValue("owner", t.owner())
                        .addValue("now", clock.instant().atOffset(ZoneOffset.UTC)));
    }

    @Transactional
    public void remove(UUID me, TargetType type, UUID id) {
        named.update("delete from reaction where user_id = :me and target_type = :type and target_id = :id",
                of(me, access.requireReadable(me, type, id)));
    }

    @Transactional(readOnly = true)
    public Reactions list(UUID me, TargetType type, UUID id) {
        Target t = access.requireReadable(me, type, id);
        access.requireFriendOrOwner(me, t);
        Set<UUID> who = new HashSet<>(named.queryForList("select r.user_id from reaction r join app_user u on u.id = r.user_id"
                + " where r.target_type = :type and r.target_id = :id and " + SocialSql.authorShown("u"),
                of(me, t), UUID.class));
        int count = who.size();
        boolean mine = who.remove(me);
        List<Person> shown = people.people(me, who).values().stream()
                .sorted(Comparator.comparing((Person p) -> p.relation() != Relation.FRIEND)
                        .thenComparing(Person::displayName, String.CASE_INSENSITIVE_ORDER).thenComparing(Person::id))
                .limit(MAX_PEOPLE).toList();
        return new Reactions(count, mine, shown);
    }

    private static MapSqlParameterSource of(UUID me, Target t) {
        return new MapSqlParameterSource("me", me).addValue("type", t.type().name()).addValue("id", t.id());
    }
}
