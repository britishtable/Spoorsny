package za.kaapspoor.server.moderation;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.moderation.ModerationDtos.AdminReport;

/** Reached only with the ADMIN role; see SecurityConfig. */
@RestController
@RequestMapping(path = "/api/v1/admin/content-reports", produces = MediaType.APPLICATION_JSON_VALUE)
public class AdminContentReportController {

    private final ContentReportService service;

    AdminContentReportController(ContentReportService service) {
        this.service = service;
    }

    /** Newest first, at most 200. {@code open} true shows unresolved reports, false resolved ones, absent both. */
    @GetMapping
    public List<AdminReport> list(@RequestParam(required = false) Boolean open) {
        return service.list(open);
    }

    @PostMapping("/{id}/hide")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void hide(@PathVariable UUID id) {
        service.hide(id);
    }

    /** Takes a reported person's picture away, leaves the person as they are, and resolves the report. */
    @PostMapping("/{id}/remove-picture")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeReportedPicture(@PathVariable UUID id) {
        service.removePicture(id);
    }

    @PostMapping("/{id}/dismiss")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void dismiss(@PathVariable UUID id) {
        service.dismiss(id);
    }

    @PostMapping("/{id}/unhide")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unhide(@PathVariable UUID id) {
        service.unhide(id);
    }
}
