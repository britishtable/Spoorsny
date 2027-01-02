package za.kaapspoor.server.hike;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.nio.charset.StandardCharsets;
import java.sql.Types;
import java.util.Base64;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.Relation;
import za.kaapspoor.server.friends.PeopleSearchService;
import za.kaapspoor.server.hike.ReviewAnswers.Difficulty;
import za.kaapspoor.server.hike.ReviewAnswers.Navigation;
import za.kaapspoor.server.hike.ReviewAnswers.Safety;
import za.kaapspoor.server.hike.ReviewAnswers.Water;
import za.kaapspoor.server.hike.SharedHikeDtos.FriendHike;
import za.kaapspoor.server.hike.SharedHikeDtos.FriendHikePage;
import za.kaapspoor.server.hike.SharedHikeDtos.HikeAsFriends;
import za.kaapspoor.server.hike.SharedHikeDtos.HikeWithoutEnds;
import za.kaapspoor.server.hike.SharedHikeDtos.MapPicture;
import za.kaapspoor.server.hike.SharedHikeDtos.SharedHike;
import za.kaapspoor.server.hike.SharedHikeDtos.SharedPhoto;
import za.kaapspoor.server.hikemap.MapPictures;
import za.kaapspoor.server.photo.PhotoService;
import za.kaapspoor.server.social.SocialCounts;
import za.kaapspoor.server.social.SocialCounts.Counts;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Hikes as other people get them. Every read asks {@link HikeAccess} first, and selects only the columns
 * that may be shown: the notes are never read here, so they cannot be sent. Of the phone's summary only the
 * owner's own time is read, as a number, and the times a hike started and finished only to
 * work out its day and how long it took. Only a verified account may open someone else's hike.
 */
@Service
public class SharedHikeService {

    static final String NOT_FOUND = "We couldn't find that hike.";
    private static final ZoneId SA = ZoneId.of("Africa/Johannesburg");

    /** True when the row's hike h is :me's own and is wanted whole, not (:whole false) as the owner's friends get it. */
    private static final String WHOLE = "(h.user_id = :me and :whole)";

    /**
     * The whole hike's figures, the very ones its owner reads. Distance and climb are the line's to give, so there are
     * none for a hike with no line on the account. The time is from start to finish, never the time spent moving: the
     * hike's own, else its line's. That of the summary the owner's phone made is given only when those are not known, and
     * never for a hike that is a part of its recording: the summary may be of the whole. There is none for a hike with no times and no line.
     */
    private static final String WHOLE_FIGURES = "case when h.file_id is not null then h.distance_m end as distance_m,"
            + " case when h.file_id is not null then h.ascent_m end as ascent_m,"
            + " case when h.file_id is not null or h.finished_at is not null then coalesce("
            + "case when coalesce(h.finished_at, h.line_ended_at) >= coalesce(h.started_at, h.line_started_at) then least(" + Integer.MAX_VALUE
            + ", round(extract(epoch from coalesce(h.finished_at, h.line_ended_at) - coalesce(h.started_at, h.line_started_at)))) end, "
            + "case when h.part_moved_at is null then nullif(round(" + ownersFigure("elapsedS", Integer.MAX_VALUE) + "), 0) end"
            + ")::integer end as elapsed_s";

    /** What a hike's figures are worked out from: the whole hike's, and how much of its line :me is shown. */
    private static final String FIGURES = WHOLE_FIGURES + """
            , case when %s or not h.hide_ends or h.line is null then 1
                   else %s end as shown_share""".formatted(WHOLE, HiddenEnds.shownShareSql("h"));

    /**
     * started_at and finished_at are read to work out the day and the time taken, and go no further.
     * shown_share is how much of the hike's line :me is shown: {@link FiguresOthersSee} says what that does to
     * the distance and climb.
     */
    private static final String COLUMNS = """
            h.id, h.user_id, h.title, h.route_id, h.hiked_on, h.started_at, h.finished_at, h.description,
              h.review_difficulty, h.review_enjoyment, h.review_safety, h.review_safety_note,
              h.review_navigation, h.review_water, h.review_note,
              h.route_first, mp.file_id as map_file, mp.width as map_width, mp.height as map_height,
              %s
            """.formatted(FIGURES);
    /**
     * The hike's current map picture, one look by primary key. Whatever changes the line makes it stale in the same
     * transaction (V31), so no line is read here to compare stamps; opening the file does that.
     */
    private static final String MAP_PICTURE = " left join hike_map_picture mp on mp.hike_id = h.id and not mp.stale ";

    private static final String ONE = "select " + COLUMNS + " from hike h" + MAP_PICTURE
            + "where h.id = :id and h.deleted_at is null";

    /** The caller's own hike's line, and how much of it is left without its ends. */
    private static final String WITHOUT_ENDS = "select " + WHOLE_FIGURES + ", "
            + HiddenEnds.shownShareSql("h") + " as shown_share"
            + " from hike h where h.id = ? and h.user_id = ? and h.deleted_at is null and h.line is not null";

    /** True when :me has reported the row's hike h: a reported hike is not shown to its reporter again. */
    private static final String REPORTED_BY_ME = "exists (select 1 from content_report cr"
            + " where cr.reporter_id = :me and cr.target_type = 'HIKE' and cr.target_id = h.id)";

    /** Where a hike whose owner doesn't remember the day stands in a list by day: after every other. */
    private static final LocalDate NO_DAY = LocalDate.of(1, 1, 1);
    /** The day a hike is listed under: the same rule as {@link #row}. */
    private static final String DAY = "coalesce(h.hiked_on, (h.finished_at at time zone '" + SA.getId() + "')::date, date '" + NO_DAY + "')";

    /** The walked hikes :me may be shown, but for those :me has reported: the rest of a query that starts with hike h. */
    private static final String SHOWN_TO_ME = " join app_user u on u.id = h.user_id" + MAP_PICTURE
            + "where " + HikeAccess.doneSql() + " and h.deleted_at is null and " + HikeAccess.visibleSql()
            + " and not " + REPORTED_BY_ME;
    private static final String PAGE =
            " and (cast(:beforeDay as date) is null"
            + " or (" + DAY + ", h.id) < (cast(:beforeDay as date), cast(:beforeId as uuid)))"
            + " order by " + DAY + " desc, h.id desc limit :limit";

    /**
     * A page of the hikes of :me's friends, by keyset on (the day shown, id). Never on finished_at: next would
     * carry it, and the order alone would give it away to someone who puts hikes of their own, finished at times
     * they choose, among a friend's. Both parts of the key are on the page already. Who may see each is
     * {@link HikeAccess#visibleSql}; the join keeps it to friends, so a stranger's Everyone hike and the
     * caller's own are never here. The pair is compared in SQL: Postgres and Java order uuids differently.
     */
    private static final String LIST = "with friend as ("
            + "select user_b as id from friendship where user_a = :me"
            + " union all select user_a from friendship where user_b = :me)"
            + " select " + COLUMNS + " from friend fr join hike h on h.user_id = fr.id" + SHOWN_TO_ME + PAGE;

    /** The same page of one person's hikes, whoever they are to :me. */
    private static final String OF_ONE = "select " + COLUMNS + " from hike h" + SHOWN_TO_ME
            + " and h.user_id = :owner" + PAGE;

    /** The figures of every hike {@link #OF_ONE} would list, to add up. */
    private static final String ALL_OF_ONE = "select " + FIGURES + " from hike h" + SHOWN_TO_ME + " and h.user_id = :owner";

    static final int DEFAULT_PAGE = 20;
    static final int MAX_PAGE = 50;
    static final int FIRST_PHOTOS = 3;
    static final String BAD_PAGE = "That page link isn't valid.";

    /**
     * The live photos of some hikes, as :me gets them. Anyone but the owner is not given a photo an admin
     * has hidden or one they reported themselves, and gets a pin only when it is shown to lie outside the hidden
     * ends: with no line, or no zones for it, there is nothing to measure against, so no
     * pin is sent. Nor, for a hike whose start or end was moved, is the pin of a photo taken outside the part that is the hike,
     * or at a time that is not known: the way back may run along the part itself, so where a pin lies does not say that it
     * was dropped inside it. An end that was not moved bounds nothing. Nor is one that is off the line of such a hike: it
     * may be on what was cut away. With :whole false the owner is given what a friend would be.
     */
    private static final String PHOTOS = """
            select p.id, p.hike_id, p.description, p.taken_at, p.width, p.height,
              %s as mine, ST_X(p.pin::geometry) as lon, ST_Y(p.pin::geometry) as lat,
              case when p.pin is null then false
                   when %s then true
                   when h.line is null then false
                   when h.part_moved_at is not null and (p.taken_at is null or p.taken_at < h.part_from or p.taken_at > h.part_to) then false
                   when h.part_moved_at is not null and not ST_DWithin(p.pin, h.line, 50) then false
                   when not h.hide_ends then true
                   when %s then true
                   else false end as pinned
            from photo p
            join hike h on h.id = p.hike_id and h.user_id = p.user_id
            where p.hike_id in (:hikes) and p.deleted_at is null
              and (%s or (p.hidden_at is null and not exists (
                    select 1 from content_report cr
                    where cr.reporter_id = :me and cr.target_type = 'PHOTO' and cr.target_id = p.id)))
            order by p.hike_id, p.taken_at nulls last, p.id
            """.formatted(WHOLE, WHOLE, HiddenEnds.outsideSql("p.pin", "h"), WHOLE);

    /** True while the hike's owner's friends may open it. */
    private static final String OPEN_TO_FRIENDS = "select exists (select 1 from hike h join app_user u on u.id = h.user_id"
            + " where h.id = ? and h.visibility <> 'PRIVATE' and " + HikeAccess.shownSql() + " and h.deleted_at is null"
            + " and h.hidden_at is null and u.hidden_at is null)";

    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate named;
    private final PhotoService photoFiles;
    private final HikeAccess access;
    private final SharedLines lines;
    private final PeopleSearchService people;
    private final Verification verification;
    private final SocialCounts social;
    private final MapPictures mapPictures;
    /** Not final only so that a test can try the other setting. */
    private FiguresOthersSee othersSee = FiguresOthersSee.NOW;

    SharedHikeService(JdbcTemplate jdbc, NamedParameterJdbcTemplate named, PhotoService photoFiles, HikeAccess access,
            SharedLines lines, PeopleSearchService people, Verification verification, SocialCounts social,
            MapPictures mapPictures) {
        this.mapPictures = mapPictures;
        this.social = social;
        this.jdbc = jdbc;
        this.named = named;
        this.photoFiles = photoFiles;
        this.access = access;
        this.lines = lines;
        this.people = people;
        this.verification = verification;
    }

    private record Row(UUID id, UUID owner, String title, String routeId, LocalDate date, Double distanceM, Integer ascentM,
            Integer durationS, String description, HikeDtos.Review review, boolean endsHidden,
            boolean loggedByHand, UUID mapFile, int mapWidth, int mapHeight, boolean routeFirst) {}

    /**
     * One hike as :me may see it. {@code asFriends} gives its owner exactly what a friend of theirs gets: the line,
     * pins and figures as they get them, no clock times, and nothing at all while friends would get nothing.
     */
    @Transactional(readOnly = true)
    public SharedHike hike(UUID me, UUID id, boolean asFriends) {
        if (!isActive(me)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Optional<Row> found = named.query(ONE,
                new MapSqlParameterSource("me", me).addValue("id", id).addValue("whole", !asFriends),
                (rs, n) -> row(rs)).stream().findFirst();
        boolean mine = found.isPresent() && found.get().owner().equals(me);
        if (!mine) {
            // Asked before anything about the hike is: an unverified account learns nothing from the answer.
            verification.require(me);
        }
        if (found.isEmpty() || !access.canView(me, id) || (!mine && reportedByMe(me, id))
                || (mine && asFriends && !openToFriends(id))) {
            throw notFound();
        }
        Row r = found.get();
        Person person = mine ? people.self(me) : people.reached(me, r.owner()).orElseThrow(SharedHikeService::notFound);
        double[][][] line = lines.lineFor(asFriends ? null : me, id);
        return new SharedHike(id, person, r.title(), r.routeId(), r.date(), r.distanceM(), r.ascentM(), r.durationS(),
                r.description(), r.review(), line, bbox(line),
                photos(me, List.of(id), !asFriends, true, Integer.MAX_VALUE).getOrDefault(id, new Photos()).first,
                line != null && r.endsHidden(), r.loggedByHand(), mine, mapPicture(me, r), r.routeFirst());
    }

    /** The line of the caller's own hike as a friend who may open it gets it now, to draw its map picture from. */
    @Transactional(readOnly = true)
    public HikeAsFriends asFriends(UUID me, UUID id) {
        if (!isActive(me)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (jdbc.queryForList("select id from hike where id = ? and user_id = ? and deleted_at is null", UUID.class, id, me).isEmpty()) {
            throw notFound();
        }
        SharedLines.Stamped friends = lines.asFriends(id);
        return new HikeAsFriends(friends.line(), friends.stamp());
    }

    /** The caller's own hike with its ends always left off, the same line and figures a friend gets when they are hidden. */
    @Transactional(readOnly = true)
    public HikeWithoutEnds withoutEnds(UUID me, UUID id) {
        if (!isActive(me)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        double[][][] line = lines.withoutEnds(id);
        return jdbc.query(WITHOUT_ENDS, (rs, n) -> {
            double share = line == null ? 0 : rs.getDouble("shown_share");
            return new HikeWithoutEnds(line, distance(rs, share), ascent(rs, share), (Integer) rs.getObject("elapsed_s"));
        }, id, me).stream().findFirst().orElseThrow(SharedHikeService::notFound);
    }

    @Transactional(readOnly = true)
    public FriendHikePage friendsHikes(UUID me, String before, int limit) {
        if (!isActive(me)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        verification.require(me);
        return page(me, LIST, null, before, limit);
    }

    /**
     * A page of one person's hikes, for their profile: the ones :me may be shown, or every one walked when they
     * are :me's own. The caller has already established that :me may open that person's profile.
     */
    @Transactional(readOnly = true)
    public FriendHikePage hikesOf(UUID me, Person owner, String before, int limit) {
        return page(me, OF_ONE, owner, before, limit);
    }

    /** How many hikes, and the distance and climb of those with a line. */
    public record Totals(int hikes, double distanceM, int ascentM) {}

    /**
     * The hikes {@link #hikesOf} lists, added up from the very figures :me is shown for each: the whole hikes' for
     * their owner. Never a whole total beside parts: that would say how much was left off.
     */
    @Transactional(readOnly = true)
    public Totals totalsOf(UUID me, UUID owner) {
        List<Totals> each = named.query(ALL_OF_ONE, new MapSqlParameterSource("me", me).addValue("owner", owner).addValue("whole", true),
                (rs, n) -> {
                    double share = rs.getDouble("shown_share");
                    Double distance = distance(rs, share);
                    Integer ascent = ascent(rs, share);
                    return new Totals(1, distance == null ? 0 : distance, ascent == null ? 0 : ascent);
                });
        return new Totals(each.size(), each.stream().mapToDouble(Totals::distanceM).sum(),
                each.stream().mapToInt(Totals::ascentM).sum());
    }

    private FriendHikePage page(UUID me, String sql, Person owner, String before, int limit) {
        if (limit < 1) {
            throw new BadRequestException("limit must be at least 1.");
        }
        int size = Math.min(limit, MAX_PAGE);
        Cursor cursor = before == null || before.isEmpty() ? null : Cursor.read(before);
        List<Row> rows = named.query(sql, new MapSqlParameterSource("me", me).addValue("whole", true)
                        .addValue("owner", owner == null ? null : owner.id(), Types.OTHER)
                        .addValue("beforeDay", cursor == null ? null : cursor.day(), Types.DATE)
                        .addValue("beforeId", cursor == null ? null : cursor.id(), Types.OTHER)
                        .addValue("limit", size + 1),
                (rs, n) -> row(rs));
        boolean more = rows.size() > size;
        List<Row> shown = more ? rows.subList(0, size) : rows;
        Map<UUID, Photos> photos = photos(me, shown.stream().map(Row::id).toList(), true, false, FIRST_PHOTOS);
        // What was said is for the owner and their friends, as SocialAccess has it on the hike: a stranger reading a
        // profile is told nothing was, whether or not anything was. The list of friends' hikes has only friends' in it.
        boolean mayRead = owner == null || owner.id().equals(me) || owner.relation() == Relation.FRIEND;
        Map<UUID, Counts> said = mayRead ? social.of(me, shown.stream().map(Row::id).toList()) : Map.of();
        Map<UUID, Optional<Person>> owners = new HashMap<>();
        if (owner != null) {
            owners.put(owner.id(), Optional.of(owner));
        }
        List<FriendHike> hikes = new ArrayList<>();
        for (Row r : shown) {
            Optional<Person> person = owners.computeIfAbsent(r.owner(), id -> people.person(me, id));
            if (person.isEmpty()) {
                continue;
            }
            Photos of = photos.getOrDefault(r.id(), new Photos());
            Counts talk = said.getOrDefault(r.id(), Counts.NONE);
            hikes.add(new FriendHike(r.id(), person.get(), r.title(), r.routeId(), r.date(), r.distanceM(), r.ascentM(),
                    r.durationS(), of.count, of.first, talk.reactions(), talk.comments(), talk.reacted(), r.loggedByHand(),
                    mapPicture(me, r), r.routeFirst()));
        }
        Row last = shown.isEmpty() ? null : shown.get(shown.size() - 1);
        return new FriendHikePage(hikes, more ? new Cursor(last.date() == null ? NO_DAY : last.date(), last.id()).write() : null);
    }

    /**
     * Where a page ended: the app hands it back as {@code before}. Anyone can decode it, so it holds only what
     * the page's last hike already shows. A made-up one tells its maker nothing: hikes are placed by day and id.
     */
    private record Cursor(LocalDate day, UUID id) {

        String write() {
            return Base64.getUrlEncoder().withoutPadding()
                    .encodeToString((day + "|" + id).getBytes(StandardCharsets.UTF_8));
        }

        static Cursor read(String text) {
            try {
                String[] parts = new String(Base64.getUrlDecoder().decode(text), StandardCharsets.UTF_8).split("\\|");
                if (parts.length != 2) {
                    throw new BadRequestException(BAD_PAGE);
                }
                LocalDate day = LocalDate.parse(parts[0]);
                if (day.getYear() < 1 || day.getYear() > 9999) {
                    throw new BadRequestException(BAD_PAGE);
                }
                return new Cursor(day, UUID.fromString(parts[1]));
            } catch (IllegalArgumentException | DateTimeParseException e) {
                throw new BadRequestException(BAD_PAGE);
            }
        }
    }

    /** Some of a hike's photos, and how many it has that this viewer may see. */
    private static final class Photos {
        final List<SharedPhoto> first = new ArrayList<>();
        int count;
    }

    /**
     * Each hike's photos in the order they are shown: by when they were taken, a photo with no time last.
     * At most {@code most} of each hike's are built (and their links signed); the rest are only counted.
     * The caller has already established that :me may see every hike asked for. With sharing switched off
     * only a hike's owner gets any. {@code whole} false gives the owner what a friend gets.
     */
    private Map<UUID, Photos> photos(UUID me, List<UUID> hikeIds, boolean whole, boolean withPins, int most) {
        Map<UUID, Photos> byHike = new HashMap<>();
        if (hikeIds.isEmpty()) {
            return byHike;
        }
        boolean shared = photoFiles.shared();
        named.query(PHOTOS, new MapSqlParameterSource("me", me).addValue("hikes", hikeIds).addValue("whole", whole), rs -> {
            boolean mine = rs.getBoolean("mine");
            if (!mine && !shared) {
                return;
            }
            Photos of = byHike.computeIfAbsent(rs.getObject("hike_id", UUID.class), k -> new Photos());
            of.count++;
            if (of.first.size() >= most) {
                return;
            }
            UUID id = rs.getObject("id", UUID.class);
            double[] pin = withPins && rs.getBoolean("pinned") ? new double[] {rs.getDouble("lon"), rs.getDouble("lat")} : null;
            // When a photo was taken says when the hike set out: its owner's only.
            Instant takenAt = mine ? instant(rs, "taken_at") : null;
            of.first.add(new SharedPhoto(id, rs.getString("description"), takenAt, pin, rs.getInt("width"),
                    rs.getInt("height"), photoFiles.thumbUrl(me, id)));
        });
        return byHike;
    }

    private Row row(ResultSet rs) throws SQLException {
        Instant started = instant(rs, "started_at");
        Instant finished = instant(rs, "finished_at");
        LocalDate date = rs.getObject("hiked_on", LocalDate.class);
        if (date == null && finished != null) {
            date = finished.atZone(SA).toLocalDate();
        }
        double share = rs.getDouble("shown_share");
        return new Row(rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class), rs.getString("title"), rs.getString("route_id"), date,
                distance(rs, share), ascent(rs, share),
                (Integer) rs.getObject("elapsed_s"), rs.getString("description"), review(rs), share < 1, started == null && finished == null,
                rs.getObject("map_file", UUID.class), rs.getInt("map_width"), rs.getInt("map_height"), rs.getBoolean("route_first"));
    }

    /** The caller has already established that :me may see the hike. */
    private MapPicture mapPicture(UUID me, Row r) {
        return r.mapFile() == null ? null
                : new MapPicture(mapPictures.url(me, r.id(), r.mapFile()), r.mapWidth(), r.mapHeight());
    }

    /** The distance to give someone shown this much of the line; null with no line, or when they are given none of it. */
    private Double distance(ResultSet rs, double lineShown) throws SQLException {
        return shown((Double) rs.getObject("distance_m"), othersSee.shareOf(lineShown));
    }

    private Integer ascent(ResultSet rs, double lineShown) throws SQLException {
        Integer whole = (Integer) rs.getObject("ascent_m");
        double share = othersSee.shareOf(lineShown);
        if (whole == null || share >= 1) {
            return whole;
        }
        Double part = shown(whole.doubleValue(), share);
        return part == null ? null : (Integer) part.intValue();
    }

    /** The part of a whole figure that goes with the part shown, to the nearest 10; null when none of it is shown. */
    private static Double shown(Double whole, double share) {
        return whole == null || share >= 1 ? whole : share <= 0 ? null : (Double) (Math.round(whole * share / 10) * 10.0);
    }

    /** SQL: a figure of the summary the owner's phone made, as numeric; null unless it is a number from 0 to max. */
    private static String ownersFigure(String name, double max) {
        String value = "h.summary -> 'actual' -> '" + name + "'";
        // One case inside the other: the cast is only ever made of a number. The app owns the summary's shape.
        return "case when jsonb_typeof(" + value + ") = 'number' then case when (" + value + ")::numeric between 0 and "
                + (long) max + " then (" + value + ")::numeric end end";
    }

    private static HikeDtos.Review review(ResultSet rs) throws SQLException {
        String difficulty = rs.getString("review_difficulty");
        Integer enjoyment = (Integer) rs.getObject("review_enjoyment", Integer.class);
        String safety = rs.getString("review_safety");
        String safetyNote = rs.getString("review_safety_note");
        String navigation = rs.getString("review_navigation");
        String water = rs.getString("review_water");
        String note = rs.getString("review_note");
        if (difficulty == null && enjoyment == null && safety == null && safetyNote == null && navigation == null
                && water == null && note == null) {
            return null;
        }
        return new HikeDtos.Review(difficulty == null ? null : Difficulty.valueOf(difficulty), enjoyment,
                safety == null ? null : Safety.valueOf(safety), safetyNote,
                navigation == null ? null : Navigation.valueOf(navigation),
                water == null ? null : Water.valueOf(water), note);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime t = rs.getObject(column, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    /** [west, south, east, north] of the line that is sent, so the box says no more than the line does. */
    static double[] bbox(double[][][] line) {
        if (line == null) {
            return null;
        }
        double west = Double.POSITIVE_INFINITY;
        double south = Double.POSITIVE_INFINITY;
        double east = Double.NEGATIVE_INFINITY;
        double north = Double.NEGATIVE_INFINITY;
        for (double[][] segment : line) {
            for (double[] p : segment) {
                west = Math.min(west, p[0]);
                east = Math.max(east, p[0]);
                south = Math.min(south, p[1]);
                north = Math.max(north, p[1]);
            }
        }
        return west > east ? null : new double[] {west, south, east, north};
    }

    /** A hike its reporter reported is not shown to them again, as a reported review is not. */
    private boolean reportedByMe(UUID me, UUID hikeId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("select exists (select 1 from content_report"
                + " where reporter_id = ? and target_type = 'HIKE' and target_id = ?)", Boolean.class, me, hikeId));
    }

    private boolean openToFriends(UUID hikeId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(OPEN_TO_FRIENDS, Boolean.class, hikeId));
    }

    private boolean isActive(UUID userId) {
        Integer n = jdbc.queryForObject(
                "select count(*) from app_user where id = ? and deleted_at is null", Integer.class, userId);
        return n != null && n > 0;
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, NOT_FOUND);
    }
}
