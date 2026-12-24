package za.kaapspoor.server.account;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.media.LinkSigner;

/**
 * Links to someone else's picture. They lead to this server ({@link PictureFileController}), as the links to
 * other people's photos do and for the same reason: storage says when a file was uploaded.
 *
 * <p>A link names neither the person nor the reader it was made for. It carries a mark of the reader that only
 * this server can work out again, so that it stops the moment either of the two blocks the other.
 */
@Component
class PictureLinks {

    private static final Duration LIFE = Duration.ofHours(1);
    /**
     * Links are the same for this long, so a picture shown in many lists is fetched once. It comes off the
     * link's life, never on top of it.
     */
    static final Duration SAME_FOR = Duration.ofMinutes(10);
    /** Stands where a reader's id does: an admin sees a reported picture whoever has blocked or hidden whom. */
    private static final String ADMIN = "admin";

    private final LinkSigner signer;
    private final String apiBaseUrl;
    private final Clock clock;
    private final JdbcTemplate jdbc;

    PictureLinks(@Value("${kaapspoor.jwt-secret}") String base64Secret,
            @Value("${kaapspoor.api-base-url}") String apiBaseUrl, Clock clock, JdbcTemplate jdbc) {
        this.signer = new LinkSigner(base64Secret, "picture links v1");
        this.apiBaseUrl = apiBaseUrl.replaceAll("/+$", "");
        this.clock = clock;
        this.jdbc = jdbc;
    }

    String forReader(UUID reader, UUID owner, UUID picture) {
        return link(reader.toString(), owner, picture);
    }

    String forAdmin(UUID owner, UUID picture) {
        return link(ADMIN, owner, picture);
    }

    private String link(String reader, UUID owner, UUID picture) {
        long step = SAME_FOR.toSeconds();
        long expires = clock.instant().plus(LIFE).getEpochSecond() / step * step;
        String mark = mark(reader, owner, picture, expires);
        return apiBaseUrl + "/api/v1/pictures/" + picture + "?expires=" + expires + "&reader=" + mark
                + "&signature=" + signer.sign(signed(owner, picture, expires, mark));
    }

    private record Owner(UUID id, boolean hidden) {}

    /** Whose picture the link opens now; empty for a link that is not ours, has run out, or no longer holds. */
    Optional<UUID> ownerFor(UUID picture, long expires, String mark, String signature) {
        if (clock.instant().getEpochSecond() >= expires) {
            return Optional.empty();
        }
        // Picture ids are made up on devices, so two people could have the same one: the signature says whose is meant.
        List<Owner> owners = jdbc.query(
                "select id, hidden_at is not null as hidden from app_user where avatar_id = ? and deleted_at is null",
                (rs, n) -> new Owner(rs.getObject("id", UUID.class), rs.getBoolean("hidden")), picture);
        return owners.stream()
                .filter(o -> signer.matches(signed(o.id(), picture, expires, mark), signature))
                .filter(o -> mark.equals(mark(ADMIN, o.id(), picture, expires))
                        || !o.hidden() && !blocked(o.id(), picture, expires, mark))
                .map(Owner::id).findFirst();
    }

    private boolean blocked(UUID owner, UUID picture, long expires, String mark) {
        return jdbc.queryForList("select blocked from user_block where blocker = ?"
                        + " union select blocker from user_block where blocked = ?", UUID.class, owner, owner).stream()
                .anyMatch(other -> mark.equals(mark(other.toString(), owner, picture, expires)));
    }

    private String mark(String reader, UUID owner, UUID picture, long expires) {
        return signer.sign("reader/" + reader + "/" + owner + "/" + picture + "/" + expires).substring(0, 32);
    }

    private static String signed(UUID owner, UUID picture, long expires, String mark) {
        return "link/" + owner + "/" + picture + "/" + expires + "/" + mark;
    }
}
