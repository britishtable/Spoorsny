package za.kaapspoor.server.forecast;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * {@code kaapspoor.met.*}. MET Norway's terms require a User-Agent naming the app and a contact; ours
 * is the project site (KAAPSPOOR_MET_USER_AGENT overrides it), never a person's email.
 */
@ConfigurationProperties("kaapspoor.met")
public record MetProperties(String userAgent, String baseUrl) {}
