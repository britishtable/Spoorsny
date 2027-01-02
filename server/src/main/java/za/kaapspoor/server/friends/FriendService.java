package za.kaapspoor.server.friends;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.DisplayNames;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.friends.FriendDtos.FriendRequest;
import za.kaapspoor.server.friends.FriendDtos.FriendsOverview;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.Relation;

/**
 * Friend requests and the friends list. Silence is the point: a decline, a block, a hidden or an unsearchable
 * person all look the same to the sender (one 404 text, and a declined request keeps looking sent).
 *
 * <p>Every write locks the pair first ({@link Relations#lockPair}), so two people asking each other at once
 * end as one friendship. Accepting and declining answer the same whatever
 * happened, so a double tap or a stranger's guess changes nothing and reveals nothing.
 */
@Service
public class FriendService {

    static final String NOT_FOUND = "We couldn't find that person.";
    static final int MAX_WAITING = 20;
    static final Duration DECLINE_MEMORY = Duration.ofDays(30);

    private final JdbcTemplate jdbc;
    private final Relations relations;
    private final PeopleSearchService people;
    private final Clock clock;
    private final Verification verification;

    FriendService(JdbcTemplate jdbc, Relations relations, PeopleSearchService people, Clock clock,
            Verification verification) {
        this.verification = verification;
        this.jdbc = jdbc;
        this.relations = relations;
        this.people = people;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public FriendsOverview overview(UUID me) {
        List<Person> friends = people.withBadges(jdbc.queryForList(
                        "select case when user_a = ? then user_b else user_a end from friendship where ? in (user_a, user_b)",
                        UUID.class, me, me).stream()
                .map(id -> people.person(me, id)).flatMap(Optional::stream)
                .sorted(Comparator.comparing(Person::displayName, String.CASE_INSENSITIVE_ORDER)
                        .thenComparing(Person::id))
                .toList());
        List<FriendRequest> incoming = requests(me,
                "select r.id, r.from_user as other, r.created_at from friend_request r"
                        + " where r.to_user = ? and r.declined_at is null order by r.created_at, r.id", false);
        List<FriendRequest> outgoing = requests(me,
                "select r.id, r.to_user as other, r.created_at from friend_request r"
                        + " where r.from_user = ? and r.cancelled_at is null order by r.created_at, r.id", true);
        return new FriendsOverview(friends, incoming, outgoing);
    }

    /** Outgoing requests list everyone not deleted, so a block or a decline never changes what the sender sees. */
    private List<FriendRequest> requests(UUID me, String sql, boolean outgoing) {
        record Row(UUID id, UUID other, Instant at) {}
        return jdbc.query(sql, (rs, i) -> new Row(rs.getObject("id", UUID.class), rs.getObject("other", UUID.class),
                        rs.getObject("created_at", OffsetDateTime.class).toInstant()), me).stream()
                .map(r -> (outgoing ? asked(r.other()) : people.person(me, r.other()))
                        .map(p -> new FriendRequest(r.id(), p, r.at())))
                .flatMap(Optional::stream)
                .toList();
    }

    @Transactional
    public Person send(UUID me, UUID target) {
        verification.require(me);
        if (me.equals(target)) {
            throw notFound();
        }
        relations.lockPair(me, target);
        Integer users = jdbc.queryForObject("select count(*) from app_user where id in (?, ?)", Integer.class, me, target);
        if (users == null || users < 2) {
            throw notFound();
        }
        Optional<Person> asked = asked(target);
        if (asked.isEmpty()) {
            throw notFound();
        }
        // A waiting repeat is answered first, before the block, hidden and searchable checks: a person who
        // blocked or declined me must look the same, and going unsearchable later gives nothing away.
        Instant now = clock.instant();
        record Mine(boolean cancelled, OffsetDateTime declinedAt) {}
        Optional<Mine> mine = jdbc.query(
                "select cancelled_at is not null as cancelled, declined_at from friend_request where from_user = ? and to_user = ?",
                (rs, i) -> new Mine(rs.getBoolean("cancelled"), rs.getObject("declined_at", OffsetDateTime.class)),
                me, target).stream().findFirst();
        if (mine.isPresent() && !mine.get().cancelled()) {
            return asked.get();
        }
        // A cancelled request (only a declined one is ever kept) never answers early: asking again takes the
        // fresh path in full, so a decline answers exactly as no answer would. Only at the very end does a
        // recent decline come back quietly in place of a new request; an older one is forgotten now.
        boolean revive = false;
        if (mine.isPresent()) {
            revive = mine.get().declinedAt().toInstant().isAfter(now.minus(DECLINE_MEMORY));
            if (!revive) {
                jdbc.update("delete from friend_request where from_user = ? and to_user = ?", me, target);
            }
        }
        if (relations.blockedEitherWay(me, target) || people.person(me, target).isEmpty()) {
            throw notFound();
        }
        if (relations.areFriends(me, target)) {
            return person(me, target);
        }
        // Even a request I declined counts: from their side it was still waiting. One they cancelled does not.
        boolean theyAskedMe = exists("select exists (select 1 from friend_request where from_user = ? and to_user = ?"
                + " and cancelled_at is null)", target, me);
        // An unverified account cannot be found, so it cannot be asked either (it may not be its owner's yet).
        if (!theyAskedMe && !exists("select u.searchable and " + Verification.sql("u") + " from app_user u where u.id = ?",
                target)) {
            throw notFound();
        }
        boolean hiddenSender = exists("select hidden_at is not null from app_user where id = ?", me);
        if (hiddenSender) {
            return sent(person(me, target));
        }
        if (theyAskedMe) {
            // befriend deletes every request between the pair, the cancelled one included.
            // They had asked first, so this is the answer to their request, whether or not I once declined it.
            relations.befriend(me, target, target);
            return person(me, target);
        }
        checkWaitingCap(me);
        if (revive) {
            // The other person declined this lately: it comes back as it was, declined, and they see nothing new.
            jdbc.update("update friend_request set cancelled_at = null, created_at = ? where from_user = ? and to_user = ?",
                    at(now), me, target);
        } else {
            jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, ?)",
                    UUID.randomUUID(), me, target, at(now));
        }
        return sent(person(me, target));
    }

    /**
     * Every request the sender has not cancelled counts, declined or not, however old: from the sender's side a
     * declined request is still waiting, so the cap must not move when one is declined.
     */
    private void checkWaitingCap(UUID me) {
        Integer waiting = jdbc.queryForObject(
                "select count(*) from friend_request where from_user = ? and cancelled_at is null", Integer.class, me);
        if (waiting != null && waiting >= MAX_WAITING) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "You have " + MAX_WAITING + " requests waiting. Cancel one, or wait for an answer.");
        }
    }

    /** Quiet by design: anything but a waiting request addressed to me does nothing, and looks the same. */
    @Transactional
    public void accept(UUID me, UUID requestId) {
        verification.require(me);
        UUID from = waitingSender(me, requestId);
        if (from == null) {
            return;
        }
        relations.lockPair(me, from);
        // A hidden account makes no friends, as its requests go nowhere; the answer is the same.
        boolean hiddenMe = exists("select hidden_at is not null from app_user where id = ?", me);
        if (!hiddenMe && waitingSender(me, requestId) != null && people.person(me, from).isPresent()) {
            relations.befriend(me, from, from);
        }
    }

    @Transactional
    public void decline(UUID me, UUID requestId) {
        UUID from = waitingSender(me, requestId);
        if (from == null) {
            return;
        }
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
        // A declined request is kept, marked cancelled, so that cancelling and asking again cannot get past a
        // decline, and so the cap cannot tell which requests were declined. Any other is simply deleted.
        jdbc.update("update friend_request set cancelled_at = ? where id = ? and from_user = ?"
                + " and declined_at is not null and cancelled_at is null", at(clock.instant()), requestId, me);
        jdbc.update("delete from friend_request where id = ? and from_user = ? and declined_at is null", requestId, me);
    }

    @Transactional
    public void remove(UUID me, UUID other) {
        relations.lockPair(me, other);
        jdbc.update("delete from friendship where user_a = least(?::uuid, ?::uuid) and user_b = greatest(?::uuid, ?::uuid)",
                me, other, me, other);
        // A declined request stays: removing someone who isn't a friend must not wipe their decline.
        jdbc.update("delete from friend_request where ((from_user = ? and to_user = ?) or (from_user = ? and to_user = ?))"
                + " and declined_at is null", me, other, other, me);
    }

    /** The sender of a waiting (not declined) request addressed to me, or null. */
    private UUID waitingSender(UUID me, UUID requestId) {
        return jdbc.queryForList("select from_user from friend_request where id = ? and to_user = ? and declined_at is null",
                UUID.class, requestId, me).stream().findFirst().orElse(null);
    }

    /** The person as seen after a write; a person who just vanished from view is a 404. */
    private Person person(UUID me, UUID other) {
        return people.person(me, other).orElseThrow(FriendService::notFound);
    }

    /**
     * A person I have asked (or am asking), as REQUEST_SENT, if not deleted. Blocks and hiding are ignored and the
     * mutual-friend count is always 0, because a block changes the real count and the sender must not see it move.
     * No picture either, for the same reason: one that went would say so.
     */
    private Optional<Person> asked(UUID other) {
        return jdbc.query("select id, display_name from app_user where id = ? and deleted_at is null",
                (rs, i) -> {
                    String name = rs.getString("display_name");
                    return new Person(rs.getObject("id", UUID.class), name, DisplayNames.initials(name), 0, Relation.REQUEST_SENT);
                }, other).stream().findFirst();
    }

    /** As {@link #asked} gives them from now on: no picture. */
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
