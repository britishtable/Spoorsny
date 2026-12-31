package za.kaapspoor.server.web;

import io.swagger.v3.oas.annotations.Hidden;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Where an app from before hikes had their own lines synced hikes and tracks. Answering it as before would lose its
 * hikes' links to their tracks and make duplicates when it moved; told to update, it keeps everything on the phone.
 */
@Hidden
@RestController
public class RetiredSyncController {

    @GetMapping("/api/v1/hikes")
    void hikes() {
        throw gone();
    }

    @PutMapping("/api/v1/hikes/{id}")
    void hike() {
        throw gone();
    }

    @RequestMapping({"/api/v1/tracks", "/api/v1/tracks/**"})
    void tracks() {
        throw gone();
    }

    private static ResponseStatusException gone() {
        return new ResponseStatusException(HttpStatus.GONE,
                "This version of the app can no longer sync. Update it and nothing is lost.");
    }
}
