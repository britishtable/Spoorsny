package za.kaapspoor.server.profile;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.PeopleSearchService;
import za.kaapspoor.server.hike.SharedHikeDtos.FriendHikePage;
import za.kaapspoor.server.hike.SharedHikeService;
import za.kaapspoor.server.hike.SharedHikeService.Totals;
import za.kaapspoor.server.profile.ProfileDtos.AreaCount;
import za.kaapspoor.server.profile.ProfileDtos.PlaceRef;
import za.kaapspoor.server.profile.ProfileDtos.Profile;
import za.kaapspoor.server.profile.ProfileDtos.ProfilePlace;
import za.kaapspoor.server.profile.ProfileDtos.Stats;
import za.kaapspoor.server.visit.VisitAccess;

/**
 * A profile: a person's name and picture, and their hikes, figures and places as far as the reader may see
 * them. Nothing of its own is stored and there is no rule of its own for what is shared: hikes and figures
 * come from {@link SharedHikeService} and places from {@link VisitAccess}, so a profile can count nothing the
 * reader could not open. While {@code kaapspoor.visits.shared} is off, places are the person's own only.
 */
@Service
public class ProfileService {

    static final String NOT_FOUND = "We couldn't find that person.";
    private static final ZoneId SA = ZoneId.of("Africa/Johannesburg");

    /** The places of :id that :me may see, retired ones left out, as "Places you've been" leaves them out. */
    private static final String VISITS = " from visit v join app_user u on u.id = v.user_id"
            + " join landmark l on l.id = v.landmark_id and l.retired_at is null"
            + " left join hike h on h.id = v.hike_id where v.user_id = :id and ";

    private final NamedParameterJdbcTemplate jdbc;
    private final PeopleSearchService people;
    private final Verification verification;
    private final SharedHikeService hikes;
    private final VisitAccess visits;
    private final Clock clock;

    ProfileService(NamedParameterJdbcTemplate jdbc, PeopleSearchService people, Verification verification,
            SharedHikeService hikes, VisitAccess visits, Clock clock) {
        this.jdbc = jdbc;
        this.people = people;
        this.verification = verification;
        this.hikes = hikes;
        this.visits = visits;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public Profile profile(UUID me, UUID id) {
        Person person = people.withBadges(List.of(open(me, id))).get(0);
        Totals totals = hikes.totalsOf(me, id);

        String year = String.valueOf(LocalDate.ofInstant(clock.instant(), SA).getYear());
        Map<String, Integer> been = new HashMap<>();
        int[] places = new int[2];
        jdbc.query("select l.region, bool_or(case when v.hike_id is null then coalesce(left(v.visited_on, 4) = :year, false)"
                        + " else coalesce(to_char(coalesce(h.hiked_on, (h.finished_at at time zone '" + SA.getId()
                        + "')::date), 'YYYY') = :year, false) end) as this_year"
                        + VISITS + visits.listSql() + " group by l.region, l.id",
                params(me, id).addValue("year", year), rs -> {
                    been.merge(rs.getString("region"), 1, Integer::sum);
                    places[0]++;
                    if (rs.getBoolean("this_year")) {
                        places[1]++;
                    }
                });
        List<AreaCount> areas = been.isEmpty() ? List.of() : jdbc.query(
                "select region, count(*) as n from landmark where retired_at is null and region in (:regions) group by region",
                new MapSqlParameterSource("regions", been.keySet()),
                (rs, n) -> new AreaCount(rs.getString("region"), been.get(rs.getString("region")), rs.getInt("n"))).stream()
                .sorted(Comparator.comparingInt(AreaCount::been).reversed().thenComparing(AreaCount::region))
                .toList();
        return new Profile(person, me.equals(id),
                new Stats(totals.hikes(), totals.distanceM(), totals.ascentM(), places[0], places[1]), areas);
    }

    @Transactional(readOnly = true)
    public FriendHikePage hikes(UUID me, UUID id, String before, int limit) {
        return hikes.hikesOf(me, open(me, id), before, limit);
    }

    @Transactional(readOnly = true)
    public List<ProfilePlace> places(UUID me, UUID id, String region) {
        open(me, id);
        return jdbc.query("select l.id, l.name, l.kind, l.region, count(*) as times" + VISITS + visits.listSql()
                        + " and l.region = :region group by l.id, l.name, l.kind, l.region order by l.name, l.id",
                params(me, id).addValue("region", region),
                (rs, n) -> new ProfilePlace(new PlaceRef(rs.getString("id"), rs.getString("name"), rs.getString("kind"),
                        rs.getString("region")), rs.getInt("times")));
    }

    /**
     * The person, when the reader may open their profile. A verified reader only, asked before anything about
     * the person is; then one 404 for someone unknown, deleted, hidden, unverified, or blocked either way.
     */
    private Person open(UUID me, UUID id) {
        if (jdbc.queryForList("select id from app_user where id = :me and deleted_at is null",
                new MapSqlParameterSource("me", me), UUID.class).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (me.equals(id)) {
            return people.self(me);
        }
        verification.require(me);
        return people.reached(me, id).filter(p -> verification.isVerified(id))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, NOT_FOUND));
    }

    private static MapSqlParameterSource params(UUID me, UUID id) {
        return new MapSqlParameterSource("me", me).addValue("id", id);
    }
}
