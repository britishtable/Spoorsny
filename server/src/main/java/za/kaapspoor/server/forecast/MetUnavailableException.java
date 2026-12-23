package za.kaapspoor.server.forecast;

import java.time.Duration;

/** MET cannot be asked or did not answer, and nothing is cached for the position. */
public class MetUnavailableException extends Exception {

    private final Duration retryAfter;

    MetUnavailableException(String message, Duration retryAfter, Throwable cause) {
        super(message, cause);
        this.retryAfter = retryAfter;
    }

    /** How long the caller should wait before trying again. */
    public Duration retryAfter() {
        return retryAfter;
    }
}
