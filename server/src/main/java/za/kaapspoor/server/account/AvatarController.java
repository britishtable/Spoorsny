package za.kaapspoor.server.account;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.account.MeController.MeResponse;
import za.kaapspoor.server.media.MediaStore.Signed;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

/** The caller's own picture. The device makes the small copy and puts it in storage; this says where, and checks it. */
@RestController
@RequestMapping(path = "/api/v1/me/avatar", produces = MediaType.APPLICATION_JSON_VALUE)
public class AvatarController {

    /** id is made up on the device, a new one for every picture. */
    public record AvatarUploadRequest(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED, description = "The file's size, at most 300,000") Long bytes) {}

    public record AvatarWrite(@Schema(requiredMode = REQUIRED) UUID id) {}

    private final AvatarService avatars;
    private final MeController me;
    private final RateLimits limits;

    AvatarController(AvatarService avatars, MeController me, RateLimits limits) {
        this.avatars = avatars;
        this.me = me;
        this.limits = limits;
    }

    /** A signed PUT for a new picture, of exactly the declared size. */
    @PostMapping("/upload")
    public Signed uploadPicture(@AuthenticationPrincipal Jwt jwt, @RequestBody AvatarUploadRequest body) {
        limits.hit(Limit.AVATAR_UPLOAD_ACCOUNT, jwt.getSubject());
        return avatars.uploadUrl(UUID.fromString(jwt.getSubject()), body.id(), body.bytes());
    }

    /** Puts the uploaded picture in place of the one before. */
    @PutMapping
    public MeResponse setPicture(@AuthenticationPrincipal Jwt jwt, @RequestBody AvatarWrite body) {
        avatars.set(UUID.fromString(jwt.getSubject()), body.id());
        return me.get(jwt);
    }

    @DeleteMapping
    public MeResponse removePicture(@AuthenticationPrincipal Jwt jwt) {
        avatars.clear(UUID.fromString(jwt.getSubject()));
        return me.get(jwt);
    }
}
