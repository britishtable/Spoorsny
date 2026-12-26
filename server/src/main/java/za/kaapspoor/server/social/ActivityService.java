package za.kaapspoor.server.social;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.PeopleSearchService;
import za.kaapspoor.server.friends.Relations;
import za.kaapspoor.server.hike.HikeAccess;
import za.kaapspoor.server.social.SocialDtos.AcceptedRequest;
import za.kaapspoor.server.social.SocialDtos.FriendsActivity;
import za.kaapspoor.server.social.SocialDtos.HikeActivity;
import za.kaapspoor.server.social.SocialDtos.HikeAnswers;
import za.kaapspoor.server.social.SocialDtos.HikeNews;
import za.kaapspoor.server.social.SocialDtos.MyComment;
import za.kaapspoor.server.social.SocialDtos.MyReaction;
import za.kaapspoor.server.social.SocialDtos.MyWords;
import za.kaapspoor.server.social.SocialDtos.TargetType;

/**
 * What others have said on the caller's hikes, and after the caller on friends' hikes, since they last looked; who
 * accepted their friend requests; and what the caller has said themselves.
 */
@Service
public class ActivityService {

    static final int MAX_HIKES = 50;
    /** Far more than anyone has: past it, a hike's counts would be missing from the lists. */
    static final int MAX_SPOKEN_ON = 500;

    /** Everything said on :me's hikes that :me is shown, but for who said it. */
    private static final String SAID = "with said as ("
            + "select r.target_id, r.user_id, r.created_at, true as reaction from reaction r"
            + " where r.target_user_id = :me and r.target_type = 'HIKE'"
            + " union all select c.target_id, c.user_id, c.created_at, false from comment c"
            + " where c.target_user_id = :me and c.target_type = 'HIKE' and " + SocialSql.commentShown("c") + ")";

    /** One row for each thing somebody else said on a live hike of :me's that they have not looked at since. */
    private static final String NEWS = SAID + ", news as (select s.*, h.title, h.route_id from said s"
            + " join hike h on h.id = s.target_id and h.user_id = :me and h.deleted_at is null and " + HikeAccess.doneSql()
            + " join app_user u on u.id = s.user_id"
            + " where s.user_id <> :me and (h.activity_seen_at is null or s.created_at > h.activity_seen_at)"
            + " and " + SocialSql.authorShown("u") + ")"
            + " select n.target_id, n.title, n.route_id, count(*) filter (where n.reaction) as reactions,"
            + " count(*) filter (where not n.reaction) as comments,"
            + " array(select x.user_id from news x where x.target_id = n.target_id"
            + " group by x.user_id order by max(x.created_at) desc, x.user_id limit 3) as who"
            + " from news n group by n.target_id, n.title, n.route_id"
            + " order by max(n.created_at) desc, n.target_id limit " + MAX_HIKES;

    /** The same for every hike anything stands said on: a word is fresh when it is somebody else's and :me has not looked since. */
    private static final String ON_MINE = SAID + ", spoken as (select s.*, h.title, h.route_id, h.visibility <> 'PRIVATE' and h.hidden_at is null and " + HikeAccess.shownSql() + " as shared,"
            + " s.user_id <> :me as theirs,"
            + " s.user_id <> :me and (h.activity_seen_at is null or s.created_at > h.activity_seen_at) as fresh from said s"
            + " join hike h on h.id = s.target_id and h.user_id = :me and h.deleted_at is null and " + HikeAccess.doneSql()
            + " join app_user u on u.id = s.user_id where " + SocialSql.authorShown("u")
            + "), marked as (select *, bool_or(fresh) over (partition by target_id) as any_fresh from spoken)"
            + " select m.target_id, m.title, m.route_id, m.shared, count(*) filter (where m.reaction) as reactions,"
            + " count(*) filter (where not m.reaction) as comments,"
            + " count(*) filter (where m.reaction and m.fresh) as new_reactions,"
            + " count(*) filter (where not m.reaction and m.fresh) as new_comments,"
            + " array(select x.user_id from marked x where x.target_id = m.target_id and x.theirs and x.fresh = m.any_fresh"
            + " group by x.user_id order by max(x.created_at) desc, x.user_id limit 3) as who"
            + " from marked m group by m.target_id, m.title, m.route_id, m.shared, m.any_fresh"
            + " order by max(m.created_at) filter (where m.theirs) desc nulls last, m.target_id limit " + MAX_SPOKEN_ON;

    /**
     * What others wrote after :me's first comment on somebody else's hike, while :me may read it: the conditions of
     * {@link SocialAccess} for the hike, and of the list of its comments for each comment. Friendship is asked for by
     * itself, because an Everyone hike can be opened without it and what was said there can not.
     */
    private static final String ANSWERS = "with mine as (select c.target_id, min(c.created_at) as since, max(c.answers_seen_at) as looked"
            + " from comment c where c.user_id = :me and c.target_type = 'HIKE' and c.target_user_id <> :me group by c.target_id),"
            + " later as (select c.target_id, c.user_id, c.created_at, h.title, h.route_id, h.user_id as owner,"
            + " (m.looked is null or c.created_at > m.looked) as fresh from mine m"
            + " join hike h on h.id = m.target_id join app_user u on u.id = h.user_id"
            + " join comment c on c.target_type = 'HIKE' and c.target_id = h.id join app_user w on w.id = c.user_id"
            + " where c.user_id <> :me and c.created_at > m.since and " + HikeAccess.visibleSql()
            + " and " + Relations.friendsSql("h.user_id")
            + " and not exists (select 1 from content_report hr where hr.reporter_id = :me and hr.target_type = 'HIKE' and hr.target_id = h.id)"
            + " and " + SocialSql.commentShown("c") + " and " + SocialSql.authorShown("w")
            + "), marked as (select *, bool_or(fresh) over (partition by target_id) as any_fresh from later)"
            + " select m.target_id, m.title, m.route_id, m.owner, count(*) as comments,"
            + " count(distinct m.user_id) filter (where m.fresh) as new_people,"
            + " array(select x.user_id from marked x where x.target_id = m.target_id and x.fresh = m.any_fresh"
            + " group by x.user_id order by max(x.created_at) desc, x.user_id limit 3) as who"
            + " from marked m group by m.target_id, m.title, m.route_id, m.owner, m.any_fresh"
            + " order by max(m.created_at) desc, m.target_id limit " + MAX_SPOKEN_ON;

    /** The friends who accepted a request of :me's. A decline, a block or an end to the friendship leaves no row to find. */
    private static final String ACCEPTED = "select u.id, f.acceptance_seen_at is not null as seen from friendship f"
            + " join app_user u on u.id = case when f.user_a = :me then f.user_b else f.user_a end"
            + " where :me in (f.user_a, f.user_b) and f.asked_by = :me and " + SocialSql.authorShown("u")
            + " order by f.created_at desc, u.id limit " + MAX_HIKES;

    /** The hike each of :me's own reactions or comments is on, named only while :me may still see it. */
    private static final String ON_HIKE = " left join (hike h join app_user u on u.id = h.user_id) on s.target_type = 'HIKE'"
            + " and h.id = s.target_id and " + HikeAccess.visibleSql() + " where s.user_id = :me order by s.created_at, s.id";

    private final NamedParameterJdbcTemplate named;
    private final SocialAccess access;
    private final PeopleSearchService people;
    private final Clock clock;

    ActivityService(NamedParameterJdbcTemplate named, SocialAccess access, PeopleSearchService people, Clock clock) {
        this.people = people;
        this.named = named;
        this.access = access;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<HikeNews> news(UUID me) {
        access.requireMember(me);
        record Row(UUID hike, String title, String routeId, int reactions, int comments, List<UUID> who) {}
        List<Row> rows = named.query(NEWS, new MapSqlParameterSource("me", me), (rs, n) -> new Row(
                rs.getObject("target_id", UUID.class), rs.getString("title"), rs.getString("route_id"),
                rs.getInt("reactions"), rs.getInt("comments"), List.of((UUID[]) rs.getArray("who").getArray())));
        Map<UUID, Person> found = people.people(me, rows.stream().flatMap(r -> r.who().stream()).collect(Collectors.toSet()));
        return rows.stream().map(r -> new HikeNews(r.hike(), r.title(), r.routeId(), r.reactions(), r.comments(),
                r.who().stream().map(found::get).filter(Objects::nonNull).toList())).toList();
    }

    @Transactional(readOnly = true)
    public List<HikeActivity> onMyHikes(UUID me) {
        access.requireMember(me);
        record Row(UUID hike, String title, String routeId, boolean shared, int reactions, int comments, int newReactions,
                int newComments, List<UUID> who) {}
        List<Row> rows = named.query(ON_MINE, new MapSqlParameterSource("me", me), (rs, n) -> new Row(
                rs.getObject("target_id", UUID.class), rs.getString("title"), rs.getString("route_id"), rs.getBoolean("shared"),
                rs.getInt("reactions"), rs.getInt("comments"), rs.getInt("new_reactions"), rs.getInt("new_comments"),
                List.of((UUID[]) rs.getArray("who").getArray())));
        Map<UUID, Person> found = people.people(me, rows.stream().flatMap(r -> r.who().stream()).collect(Collectors.toSet()));
        return rows.stream().map(r -> new HikeActivity(r.hike(), r.title(), r.routeId(), r.shared(), r.reactions(), r.comments(),
                r.newReactions(), r.newComments(), r.who().stream().map(found::get).filter(Objects::nonNull).toList())).toList();
    }

    @Transactional(readOnly = true)
    public FriendsActivity fromFriends(UUID me) {
        access.requireMember(me);
        MapSqlParameterSource p = new MapSqlParameterSource("me", me);
        record Answered(UUID hike, String title, String routeId, UUID owner, int comments, int newPeople, List<UUID> who) {}
        record Accepted(UUID who, boolean seen) {}
        List<Answered> answered = named.query(ANSWERS, p, (rs, n) -> new Answered(rs.getObject("target_id", UUID.class),
                rs.getString("title"), rs.getString("route_id"), rs.getObject("owner", UUID.class), rs.getInt("comments"),
                rs.getInt("new_people"), List.of((UUID[]) rs.getArray("who").getArray())));
        List<Accepted> accepted = named.query(ACCEPTED, p,
                (rs, n) -> new Accepted(rs.getObject("id", UUID.class), rs.getBoolean("seen")));
        Map<UUID, Person> found = people.people(me, Stream.concat(accepted.stream().map(Accepted::who),
                answered.stream().flatMap(a -> Stream.concat(Stream.of(a.owner()), a.who().stream()))).collect(Collectors.toSet()));
        return new FriendsActivity(
                answered.stream().filter(a -> found.containsKey(a.owner())).map(a -> new HikeAnswers(a.hike(), a.title(),
                        a.routeId(), found.get(a.owner()), a.comments(), a.newPeople(),
                        a.who().stream().map(found::get).filter(Objects::nonNull).toList())).toList(),
                accepted.stream().filter(a -> found.containsKey(a.who()))
                        .map(a -> new AcceptedRequest(found.get(a.who()), a.seen())).toList());
    }

    @Transactional
    public void acceptedSeen(UUID me, UUID other) {
        named.update("update friendship set acceptance_seen_at = :now where user_a = least(:me, :other)"
                        + " and user_b = greatest(:me, :other) and asked_by = :me and acceptance_seen_at is null",
                new MapSqlParameterSource("me", me).addValue("other", other).addValue("now", now()));
    }

    /**
     * The hike's owner has looked, or somebody who commented on it and may still read what is said there. Anyone else,
     * or an unknown hike, gets the same 404.
     */
    @Transactional
    public void seen(UUID me, UUID hikeId) {
        MapSqlParameterSource p = new MapSqlParameterSource("me", me).addValue("id", hikeId).addValue("now", now());
        int looked = named.update("update hike set activity_seen_at = :now where id = :id and user_id = :me and deleted_at is null", p);
        if (looked == 0 && access.canRead(me, TargetType.HIKE, hikeId)) {
            looked = named.update("update comment set answers_seen_at = :now where user_id = :me and target_type = 'HIKE'"
                    + " and target_id = :id", p);
        }
        if (looked == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, SocialAccess.NOT_FOUND);
        }
    }

    /** Everything the caller has said, oldest first, for their export. The times are their own. */
    @Transactional(readOnly = true)
    public MyWords mine(UUID me) {
        MapSqlParameterSource p = new MapSqlParameterSource("me", me);
        return new MyWords(
                named.query("select s.id, s.target_id, h.title, u.display_name, s.body, s.created_at, s.edited_at from comment s"
                        + ON_HIKE, p, (rs, n) -> new MyComment(rs.getObject("id", UUID.class), rs.getObject("target_id", UUID.class),
                        rs.getString("title"), rs.getString("display_name"), rs.getString("body"), at(rs, "created_at"),
                        at(rs, "edited_at"))),
                named.query("select s.id, s.target_id, h.title, u.display_name, s.kind, s.created_at from reaction s" + ON_HIKE, p,
                        (rs, n) -> new MyReaction(rs.getObject("target_id", UUID.class), rs.getString("title"),
                                rs.getString("display_name"), rs.getString("kind"), at(rs, "created_at"))));
    }

    private OffsetDateTime now() {
        return clock.instant().atOffset(ZoneOffset.UTC);
    }

    private static Instant at(ResultSet rs, String column) throws SQLException {
        OffsetDateTime t = rs.getObject(column, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }
}
