package za.kaapspoor.server.premium;

/**
 * {@code OFF}: nobody is premium, whatever the tables say. {@code TESTERS}: entitlements count, and only
 * closed testers and admins may buy. {@code ON}: anyone may.
 */
public enum PremiumMode { OFF, TESTERS, ON }
