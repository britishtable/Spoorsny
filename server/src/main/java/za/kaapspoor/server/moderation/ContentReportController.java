package za.kaapspoor.server.moderation;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.moderation.ModerationDtos.ContentReportWrite;

@RestController
@RequestMapping("/api/v1/content-reports")
public class ContentReportController {

    private final ContentReportService service;

    ContentReportController(ContentReportService service) {
        this.service = service;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void report(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ContentReportWrite body) {
        service.report(UUID.fromString(jwt.getSubject()), body);
    }
}
