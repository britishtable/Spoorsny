package za.kaapspoor.server.forecast;

import java.time.Instant;

/**
 * One answer from MET. {@code fetchedAt} is when MET last sent or confirmed (304) this body;
 * {@code lastModified} is its header verbatim, or null.
 */
public record MetAnswer(String body, Instant expires, String lastModified, Instant fetchedAt) {}
