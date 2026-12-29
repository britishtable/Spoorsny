package za.kaapspoor.server.hike;

/**
 * Which distance and climb other people are given for a hike that hides its ends, and so what a profile adds up
 * for them. The line they get is cut either way, and the time is the whole hike's either way. A hike that shows
 * its ends always gives the whole hike's figures, and so does everything its owner reads as the owner.
 */
enum FiguresOthersSee {

    /** The whole hike's. Beside the cut line, they say how long the hidden parts are together. */
    WHOLE_HIKE,

    /** Only what goes with the part of the line they are shown, rounded. */
    SHOWN_PART;

    /** THE SWITCH: change this one word to change what others see. The app's words for it are in
     * share-picture.ts and the privacy page, the API's in SharedHikeDtos. */
    static final FiguresOthersSee NOW = SHOWN_PART;

    /** The part of the whole distance and climb to give, from 0 to 1, when this much of the line is shown. */
    double shareOf(double lineShown) {
        return this == WHOLE_HIKE ? 1 : lineShown;
    }
}
