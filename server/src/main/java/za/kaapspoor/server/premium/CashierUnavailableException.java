package za.kaapspoor.server.premium;

/** A cashier did not answer, or answered something we cannot read. What we last wrote down stands. */
public class CashierUnavailableException extends RuntimeException {

    public CashierUnavailableException(String message) {
        super(message);
    }

    public CashierUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
