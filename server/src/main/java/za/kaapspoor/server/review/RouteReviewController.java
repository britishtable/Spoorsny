package za.kaapspoor.server.review;

import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.review.RouteReviewDtos.RouteReviews;

@RestController
@RequestMapping(path = "/api/v1/routes", produces = MediaType.APPLICATION_JSON_VALUE)
public class RouteReviewController {

    private final RouteReviewService service;

    RouteReviewController(RouteReviewService service) {
        this.service = service;
    }

    /** Public: no sign-in needed. A signed-in caller does not see reviews by people blocked either way. */
    @GetMapping("/{routeId}/reviews")
    public RouteReviews reviews(@PathVariable String routeId, @AuthenticationPrincipal Jwt jwt) {
        return service.reviews(routeId, jwt == null ? null : UUID.fromString(jwt.getSubject()));
    }
}
