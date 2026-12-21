package za.kaapspoor.server.friends;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.friends.FriendDtos.FriendRequest;
import za.kaapspoor.server.friends.FriendDtos.FriendsOverview;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.Relation;

/**
 * Friend requests and the friends list. Silence is the point: a decline, a block, a hidden or an unsearchable
 * person all look the same to the sender (one 404 text, and a declined request keeps looking sent).
 *
 * <p>Every write locks the pair first ({@link Relations#lockPair}), so two people asking each other at once
 * end as one friendship. An accepted request row is kept until either person removes the friend, so that
 * accepting twice can still find the person; every read ignores a request between two friends.
 */
@Service
public class FriendService {

    static final String NOT_FOUND = "We couldn't find that person.";
    static final int MAX_WAITING = 20;
    static final Duration DECLINE_MEMORY = Duration.ofDays(30);

    private static final String NO_FRIENDSHIP = " and not exists (select 1 from friendship f"
            + " where f.user_a = least(r.from_user, r.to_user) and f.user_b = greatest(r.from_user, r.to_user))";

    private final JdbcTemplate jdbc;
    private final Relations relations;
    private final PeopleSearchService people;
    private final Clock clock;

    FriendService(JdbcTemplate jdbc, Relations relations, PeopleSearchService people, Clock clock) {
        this.jdbc = jdbc;
        this.relations = relations;
        this.people = people;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public FriendsOverview overview(UUID me) {
        List<Person> friends = jdbc.queryForList(
                        "select case when user_a = ? then user_b else user_a end from friendship where ? in (user_a, user_b)",
                        UUID.class, me, me).stream()
                .map(id -> people.person(me, id)).flatMap(Optional::stream)
                .sorted(java.util.Comparator.comparing(Person::displayName, String.CASE_INSENSITIVE_ORDER)
                        .thenComparing(Person::id))
                .toList();
        List<FriendRequest> incoming = requests(me,
                "select r.id, r.from_user as other, r.created_at from friend_request r"
                        + " where r.to_user = ? and r.declined_at is null" + NO_FRIENDSHIP + " order by r.created_at, r.id");
        List<FriendRequest> outgoing = requests(me,
                "select r.id, r.to_user as other, r.created_at from friend_request r"
                        + " where r.from_user = ?" + NO_FRIENDSHIP + " order by r.created_at, r.id");
        return new FriendsOverview(friends, incoming, outgoing);
    }

    private List<FriendRequest> requests(UUID me, String sql) {
        record Row(UUID id, UUID other, Instant at) {}
        return jdbc.query(sql, (rs, i) -> new Row(rs.getObject("id", UUID.class), rs.getObject("other", UUID.class),
                        rs.getObject("created_at", OffsetDateTime.class).toInstant()), me).stream()
                .map(r -> people.person(me, r.other()).map(p -> new FriendRequest(r.id(), p, r.at())))
                .flatMap(Optional::stream)
                .toList();
    }

    @Transactional
    public Person send(UUID me, UUID target) {
        if (me.equals(target)) {
            throw notFound();
        }
        relations.lockPair(me, target);
        Integer users = jdbc.queryForObject("select count(*) from app_user where id in (?, ?)", Integer.class, me, target);
        if (users == null || users < 2) {
            throw notFound();
        }
        if (relations.blockedEitherWay(me, target) || people.person(me, target).isEmpty()) {
            throw notFound();
        }
        if (relations.areFriends(me, target)) {
            return person(me, target);
        }
        boolean theyAskedMe = exists("select exists (select 1 from friend_request"
                + " where from_user = ? and to_user = ? and declined_at is null)", target, me);
        boolean alreadyAsked = exists("select exists (select 1 from friend_request where from_user = ? and to_user = ?)",
                me, target);
        // A repeat is answered before the searchable check, so going unsearchable later gives nothing away.
        if (!alreadyAsked && !theyAskedMe && !exists("select searchable from app_user where id = ?", target)) {
            throw notFound();
        }
        boolean hiddenSender = exists("select hidden_at is not null from app_user where id = ?", me);
        if (hiddenSender) {
            return sent(person(me, target));
        }
        if (theyAskedMe) {
            relations.befriend(me, target);
            return person(me, target);
        }
        if (alreadyAsked) {
            return sent(person(me, target));
        }
        Instant now = clock.instant();
        Integer waiting = jdbc.queryForObject("select count(*) from friend_request r where r.from_user = ?"
                + " and (r.declined_at is null or r.declined_at > ?)" + NO_FRIENDSHIP, Integer.class,
                me, at(now.minus(DECLINE_MEMORY)));
        if (waiting != null && waiting >= MAX_WAITING) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "You have " + MAX_WAITING + " requests waiting. Cancel one, or wait for an answer.");
        }
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, ?)",
                UUID.randomUUID(), me, target, at(now));
        return sent(person(me, target));
    }

    @Transactional
    public Person accept(UUID me, UUID requestId) {
        UUID from = senderOf(me, requestId);
        relations.lockPair(me, from);
        if (!relations.areFriends(me, from)) {
            boolean waiting = exists("select exists (select 1 from friend_request"
                    + " where id = ? and to_user = ? and declined_at is null)", requestId, me);
            if (!waiting || relations.blockedEitherWay(me, from) || people.person(me, from).isEmpty()) {
                throw notFound();
            }
            jdbc.update("insert into friendship (user_a, user_b, created_at)"
                    + " select least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), ? on conflict do nothing",
                    me, from, me, from, at(clock.instant()));
            jdbc.update("delete from friend_request where from_user = ? and to_user = ?", me, from);
        }
        return person(me, from);
    }

    @Transactional
    public void decline(UUID me, UUID requestId) {
        UUID from = senderOf(me, requestId);
        relations.lockPair(me, from);
        jdbc.update("update friend_request set declined_at = ? where id = ? and to_user = ? and declined_at is null",
                at(clock.instant()), requestId, me);
    }

    @Transactional
    public void cancel(UUID me, UUID requestId) {
        List<UUID> to = jdbc.queryForList("select to_user from friend_request where id = ? and from_user = ?",
                UUID.class, requestId, me);
        if (to.isEmpty()) {
            return;
        }
        relations.lockPair(me, to.get(0));
        jdbc.update("delete from friend_request where id = ? and from_user = ?", requestId, me);
    }

    @Transactional
    public void remove(UUID me, UUID other) {
        relations.lockPair(me, other);
        jdbc.update("delete from friendship where user_a = least(?::uuid, ?::uuid) and user_b = greatest(?::uuid, ?::uuid)",
                me, other, me, other);
        jdbc.update("delete from friend_request where (from_user = ? and to_user = ?) or (from_user = ? and to_user = ?)",
                me, other, other, me);
    }

    /** The sender of a request addressed to me, or 404: anyone else, or an unknown id, gets the same answer. */
    private UUID senderOf(UUID me, UUID requestId) {
        return jdbc.queryForList("select from_user from friend_request where id = ? and to_user = ?",
                UUID.class, requestId, me).stream().findFirst().orElseThrow(FriendService::notFound);
    }

    /** The person as seen after a write; a person who just vanished from view is a 404. */
    private Person person(UUID me, UUID other) {
        return people.person(me, other).orElseThrow(FriendService::notFound);
    }

    private static Person sent(Person p) {
        return new Person(p.id(), p.displayName(), p.initials(), p.mutualFriends(), Relation.REQUEST_SENT);
    }

    private boolean exists(String sql, Object... args) {
        return Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class, args));
    }

    private static OffsetDateTime at(Instant t) {
        return t.atOffset(ZoneOffset.UTC);
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, NOT_FOUND);
    }
}
