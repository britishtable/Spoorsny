package za.spoorsny.app.track;

/** What Android's refusal to let the service run means for the recording, and what the hiker is told. */
final class Refusal {
    final String message;
    /** The recording is over; otherwise it is still wanted, and carries on when the app is next opened. */
    final boolean ended;

    private Refusal(String message, boolean ended) {
        this.message = message;
        this.ended = ended;
    }

    /** @param byApp the app asked for the start, not Android restarting the service after it killed the process */
    static Refusal of(boolean byApp) {
        return byApp
                ? new Refusal("The track couldn't start recording. Try again.", true)
                : new Refusal("Recording was interrupted by the phone. It carries on now the app is open again.", false);
    }
}
