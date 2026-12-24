package za.kaapspoor.server.friends;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.friends.FriendDtos.Invite;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Invite links: a token that makes whoever redeems it a friend of its owner at once. Only the SHA-256 of the
 * token is stored. Every way a link can fail to work answers the same 404, so nothing tells the cases apart.
 */
@Service
public class InviteService {

    static final String GONE = "This invite link no longer works. Ask your friend for a new one.";
    static final Duration LIFETIME = Duration.ofDays(7);
    static final int MAX_LIVE = 5;
    /** A real token is 43 characters; anything longer or oddly shaped is rejected before it is hashed. */
    private static final Pattern SHAPE = Pattern.compile("[A-Za-z0-9_-]{1,100}");

    private final JdbcTemplate jdbc;
    private final Relations relations;
    private final PeopleSearchService people;
    private final Clock clock;
    private final Verification verification;
    private final SecureRandom random = new SecureRandom();

    InviteService(JdbcTemplate jdbc, Relations relations, PeopleSearchService people, Clock clock,
            Verification verification) {
        this.verification = verification;
        this.jdbc = jdbc;
        this.relations = relations;
        this.people = people;
        this.clock = clock;
    }

    @Transactional
    public Invite create(UUID me) {
        verification.require(me);
        relations.lockPair(me, me); // serialises one person's invites so the cap of five holds
        Instant now = clock.instant();
        jdbc.update("delete from friend_invite where user_id = ? and expires_at <= ?", me, at(now));
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        Instant expires = now.plus(LIFETIME);
        jdbc.update("insert into friend_invite (id, user_id, token_hash, expires_at, created_at) values (?, ?, ?, ?, ?)",
                UUID.randomUUID(), me, hash(token), at(expires), at(now));
        jdbc.update("delete from friend_invite where user_id = ? and id not in ("
                + "select id from friend_invite where user_id = ? order by created_at desc, id desc limit ?)",
                me, me, MAX_LIVE);
        return new Invite(token, expires);
    }

    @Transactional
    public void reset(UUID me) {
        jdbc.update("delete from friend_invite where user_id = ?", me);
    }

    @Transactional
    public Person redeem(UUID me, String token) {
        verification.require(me);
        if (token == null || !SHAPE.matcher(token).matches()) {
            throw gone();
        }
        UUID owner = owner(token);
        if (owner == null) {
            throw gone();
        }
        if (owner.equals(me)) {
            throw new BadRequestException("That's your own invite link.");
        }
        relations.lockPair(me, owner);
        // Looked up again under the lock: the owner may have reset the link while we waited.
        if (owner(token) == null || relations.blockedEitherWay(me, owner)
                || exists("select hidden_at is not null from app_user where id = ?", me)) {
            throw gone();
        }
        Person person = people.person(me, owner).orElseThrow(InviteService::gone);
        relations.befriend(me, owner);
        return new Person(person.id(), person.displayName(), person.initials(), person.mutualFriends(),
                FriendDtos.Relation.FRIEND, person.avatarUrl());
    }

    /**
     * The owner of a live link whose account is neither deleted nor hidden, and is verified (a link made before
     * verification was required stops working until its owner verifies), or null.
     */
    private UUID owner(String token) {
        List<UUID> owners = jdbc.queryForList("select i.user_id from friend_invite i join app_user u on u.id = i.user_id"
                + " where i.token_hash = ? and i.expires_at > ? and u.deleted_at is null and u.hidden_at is null"
                + " and " + Verification.sql("u"),
                UUID.class, hash(token), at(clock.instant()));
        return owners.isEmpty() ? null : owners.get(0);
    }

    private boolean exists(String sql, Object... args) {
        return Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class, args));
    }

    private static byte[] hash(String token) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static OffsetDateTime at(Instant t) {
        return t.atOffset(ZoneOffset.UTC);
    }

    private static ResponseStatusException gone() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, GONE);
    }
}
