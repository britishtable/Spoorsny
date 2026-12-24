package za.kaapspoor.server.premium;

/**
 * A subscription's state. {@code TRIAL}, {@code ACTIVE}, {@code CANCELLED} (to its period end) and
 * {@code GRACE} give premium; {@code ON_HOLD}, {@code EXPIRED} and {@code REVOKED} do not.
 */
public enum SubState { TRIAL, ACTIVE, CANCELLED, GRACE, ON_HOLD, EXPIRED, REVOKED }
