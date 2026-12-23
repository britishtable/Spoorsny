package za.kaapspoor.server.forecast;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.time.ZoneId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.forecast.ForecastDtos.Forecast;
import za.kaapspoor.server.web.BadRequestException;

@RestController
@RequestMapping(path = "/api/v1/forecast", produces = MediaType.APPLICATION_JSON_VALUE)
public class ForecastController {

    private static final Logger log = LoggerFactory.getLogger(ForecastController.class);

    static final String CREDIT = "Weather data: MET Norway";
    static final String LICENCE = "https://creativecommons.org/licenses/by/4.0/";

    private static final ZoneId ZONE = ZoneId.of("Africa/Johannesburg");
    /** Wider than any ground on earth, so only nonsense is refused. */
    private static final int MIN_ALT_M = -500;
    private static final int MAX_ALT_M = 9000;

    private final MetClient met;

    ForecastController(MetClient met) {
        this.met = met;
    }

    /** Public: conditions are a safety matter and need no sign-in. */
    @GetMapping
    public Forecast forecast(
            @RequestParam double lat,
            @RequestParam double lon,
            @RequestParam(required = false) Integer alt,
            HttpServletRequest request) throws MetUnavailableException {
        // Written as "not inside" so that NaN is refused too.
        if (!(lat >= -90 && lat <= 90) || !(lon >= -180 && lon <= 180)) {
            throw new BadRequestException("lat must be -90 to 90 and lon -180 to 180");
        }
        if (alt != null && (alt < MIN_ALT_M || alt > MAX_ALT_M)) {
            throw new BadRequestException("alt must be " + MIN_ALT_M + " to " + MAX_ALT_M + " metres");
        }
        MetKey key = MetKey.of(lat, lon, alt);
        MetAnswer answer = met.get(key, client(request));
        ForecastTrim.Trimmed trimmed = trim(answer);
        return new Forecast(
                answer.fetchedAt(),
                answer.expires(),
                key.lat(),
                key.lon(),
                key.altM() == MetKey.NO_ALTITUDE ? null : key.altM(),
                trimmed.hours(),
                trimmed.days(),
                CREDIT,
                LICENCE);
    }

    /** An answer that cannot be read is MET failing, not us: the caller is told to try again. */
    private static ForecastTrim.Trimmed trim(MetAnswer answer) throws MetUnavailableException {
        try {
            return ForecastTrim.trim(answer.body(), ZONE);
        } catch (RuntimeException e) {
            log.warn("MET's answer could not be read", e);
            throw new MetUnavailableException("MET's answer could not be read", Duration.ofSeconds(60), e);
        }
    }

    /** Who is asking: Fly's proxy sets this header itself; without it (not on Fly), the peer's address. */
    private static String client(HttpServletRequest request) {
        String fly = request.getHeader("Fly-Client-IP");
        return fly != null && !fly.isBlank() ? fly : request.getRemoteAddr();
    }
}
