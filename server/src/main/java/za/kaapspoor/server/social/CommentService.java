package za.kaapspoor.server.social;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.DisplayNames;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.Relation;
import za.kaapspoor.server.friends.PeopleSearchService;
import za.kaapspoor.server.friends.Relations;
import za.kaapspoor.server.social.SocialAccess.Target;
import za.kaapspoor.server.social.SocialDtos.Comment;
import za.kaapspoor.server.social.SocialDtos.TargetType;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

/**
 * Comments on a hike. The author edits or deletes their own, and the hike's owner deletes any; nobody else can
 * do either, and is told what an unknown id is told. A deleted comment is gone.
 */
@Service
public class CommentService {

    static final String NOT_FOUND = "We couldn't find that comment.";
    static final String FULL = "This hike has as many comments as it can hold.";
    static final String HIDDEN = "This comment is hidden, so it can't be edited.";
    static final String TOO_MANY = "That's a lot of comments. Try again in a while.";
    static final int MAX_ON_TARGET = 200;
    private static final ZoneId SA = ZoneId.of("Africa/Johannesburg");

    private static final String SELECT = "select c.id, c.user_id, c.target_user_id, c.body, c.created_at,"
            + " c.edited_at is not null as edited, c.hidden_at is not null as hidden from comment c join app_user u on u.id = c.user_id where "
            + SocialSql.commentShown("c") + " and " + SocialSql.authorShown("u");

    private final NamedParameterJdbcTemplate named;
    private final SocialAccess access;
    private final Relations relations;
    private final PeopleSearchService people;
    private final RateLimits limits;
    private final Clock clock;

    CommentService(NamedParameterJdbcTemplate named, SocialAccess access, Relations relations,
            PeopleSearchService people, RateLimits limits, Clock clock) {
        this.named = named;
        this.access = access;
        this.relations = relations;
        this.people = people;
        this.limits = limits;
        this.clock = clock;
    }

    private record Row(UUID id, UUID author, UUID owner, String body, OffsetDateTime at, boolean edited, boolean hidden) {}

    @Transactional(readOnly = true)
    public List<Comment> list(UUID me, TargetType type, UUID id) {
        Target t = access.requireReadable(me, type, id);
        access.requireFriendOrOwner(me, t);
        return comments(me, " and c.target_type = :type and c.target_id = :id", of(me, t));
    }

    @Transactional
    public Comment add(UUID me, TargetType type, UUID id, String body) {
        Target t = access.lockReadable(me, type, id);
        access.requireFriendOrOwner(me, t);
        String text = CommentText.clean(body);
        Integer held = named.queryForObject("select count(*) from comment where target_type = :type and target_id = :id",
                of(me, t), Integer.class);
        if (held != null && held >= MAX_ON_TARGET) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, FULL);
        }
        limits.hit(Limit.COMMENT_ACCOUNT, me.toString(), TOO_MANY);
        UUID newId = UUID.randomUUID();
        named.update("insert into comment (id, user_id, target_type, target_id, target_user_id, body, created_at)"
                        + " values (:newId, :me, :type, :id, :owner, :body, :now)",
                of(me, t).addValue("newId", newId).addValue("owner", t.owner()).addValue("body", text)
                        .addValue("now", now()));
        return one(me, newId);
    }

    /**
     * The author only, while they can still read what is said on the hike. Saving it unchanged does not mark it
     * edited. One an admin hid stays as it was: only its author sees it, and an admin who shows it again should be
     * showing what they looked at.
     */
    @Transactional
    public Comment edit(UUID me, UUID id, String body) {
        access.requireMember(me);
        MapSqlParameterSource p = new MapSqlParameterSource("me", me).addValue("id", id);
        record Mine(TargetType type, UUID target, UUID owner) {}
        String own = "select target_type, target_id, target_user_id from comment"
                + " where id = :id and user_id = :me";
        Optional<Mine> found = named.query(own, p, (rs, n) -> new Mine(TargetType.valueOf(rs.getString(1)),
                rs.getObject(2, UUID.class), rs.getObject(3, UUID.class))).stream().findFirst();
        Mine mine = found.orElseThrow(CommentService::notFound);
        relations.lockPair(me, mine.owner());
        try {
            access.requireFriendOrOwner(me, access.requireReadable(me, mine.type(), mine.target()));
        } catch (ResponseStatusException e) {
            throw e.getStatusCode() == HttpStatus.NOT_FOUND ? notFound() : e;
        }
        // Locked: an admin hiding it now waits, and then hides what is saved here.
        List<Boolean> hidden = named.queryForList("select hidden_at is not null from comment where id = :id and user_id = :me"
                + " for update", p, Boolean.class);
        if (hidden.isEmpty()) {
            throw notFound();
        }
        if (hidden.get(0)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, HIDDEN);
        }
        named.update("update comment set edited_at = case when body = :body then edited_at else :now end,"
                        + " body = :body where id = :id and user_id = :me",
                p.addValue("body", CommentText.clean(body)).addValue("now", now()));
        return one(me, id);
    }

    /** The author, whatever has become of the hike or the friendship; or the hike's owner, for one they can see. */
    @Transactional
    public void delete(UUID me, UUID id) {
        int gone = named.update("delete from comment c where c.id = :id and (c.user_id = :me or (c.target_user_id = :me and "
                + SocialSql.commentShown("c") + " and exists (select 1 from app_user u where u.id = c.user_id and "
                + SocialSql.authorShown("u") + ")))", new MapSqlParameterSource("me", me).addValue("id", id));
        if (gone == 0) {
            throw notFound();
        }
    }

    /**
     * Whose comment it is, when {@code me} may read it; empty when they may not. One they have reported themselves
     * still counts as readable, so that reporting it again is quiet.
     */
    @Transactional(readOnly = true)
    public Optional<UUID> readableAuthor(UUID me, UUID id) {
        record Found(TargetType type, UUID target, UUID author) {}
        Optional<Found> found = named.query("select c.target_type, c.target_id, c.user_id from comment c"
                        + " join app_user u on u.id = c.user_id where c.id = :id and c.hidden_at is null and "
                        + SocialSql.authorShown("u"),
                new MapSqlParameterSource("me", me).addValue("id", id),
                (rs, n) -> new Found(TargetType.valueOf(rs.getString(1)), rs.getObject(2, UUID.class),
                        rs.getObject(3, UUID.class))).stream().findFirst();
        return found.filter(f -> access.canRead(me, f.type(), f.target())).map(Found::author);
    }

    private Comment one(UUID me, UUID id) {
        return comments(me, " and c.id = :id", new MapSqlParameterSource("me", me).addValue("id", id))
                .stream().findFirst().orElseThrow(CommentService::notFound);
    }

    private List<Comment> comments(UUID me, String which, MapSqlParameterSource p) {
        List<Row> rows = named.query(SELECT + which + " order by c.created_at, c.id limit " + MAX_ON_TARGET, p,
                (rs, n) -> new Row(rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class),
                        rs.getObject("target_user_id", UUID.class), rs.getString("body"),
                        rs.getObject("created_at", OffsetDateTime.class), rs.getBoolean("edited"),
                        rs.getBoolean("hidden")));
        Map<UUID, Person> authors = people.people(me, rows.stream().map(Row::author).collect(Collectors.toSet()));
        if (rows.stream().anyMatch(r -> r.author().equals(me))) {
            authors.put(me, self(me));
        }
        List<Comment> out = new ArrayList<>();
        for (Row r : rows) {
            Person author = authors.get(r.author());
            if (author != null) {
                boolean mine = r.author().equals(me);
                out.add(new Comment(r.id(), author, r.body(), r.at().atZoneSameInstant(SA).toLocalDate(), r.edited(),
                        mine, mine || r.owner().equals(me), r.hidden()));
            }
        }
        return out;
    }

    /** The caller as a person: the search query never returns the caller. */
    private Person self(UUID me) {
        String name = named.queryForObject("select display_name from app_user where id = :me",
                new MapSqlParameterSource("me", me), String.class);
        return new Person(me, name, DisplayNames.initials(name), 0, Relation.NONE);
    }

    private OffsetDateTime now() {
        return clock.instant().atOffset(ZoneOffset.UTC);
    }

    private static MapSqlParameterSource of(UUID me, Target t) {
        return new MapSqlParameterSource("me", me).addValue("type", t.type().name()).addValue("id", t.id());
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, NOT_FOUND);
    }
}
