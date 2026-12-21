package za.kaapspoor.server.report;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** An admin clears a route report directly, without the votes hikers need. ADMIN only (SecurityConfig). */
@RestController
@RequestMapping(path = "/api/v1/admin/reports", produces = MediaType.APPLICATION_JSON_VALUE)
public class AdminReportController {

    private final ReportService reports;

    AdminReportController(ReportService reports) {
        this.reports = reports;
    }

    @PostMapping("/{id}/clear")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void clear(@PathVariable UUID id) {
        reports.clearByAdmin(id);
    }
}
