package libs.utils;

/**
 * The leaves of the front that the native side saw, for this process: how many, and the elapsed real
 * time (whole seconds) of the last one.
 *
 * JS learns of a leave from an event, and an event waits while the JavaScript thread is busy. With this
 * record JS can tell the two cases of "JavaScript did not run for some time" apart: the count did not
 * move = the app stayed in front; the count moved = the app was away.
 *
 * The values are static: a new React context (a reload of the JavaScript) reads the values that are
 * there. A new process starts at zero.
 */
public final class FrontRecord {
    private static long leaves = 0;
    private static long lastLeaveAt = -1;

    private FrontRecord() {
    }

    /**
     * The app left the front.
     *
     * @param elapsedSeconds the elapsed real time of this moment, whole seconds
     */
    public static synchronized void leave(long elapsedSeconds) {
        leaves += 1;
        lastLeaveAt = elapsedSeconds;
    }

    /**
     * @return { the number of leaves, the elapsed real time of the last one (-1: none yet) }
     */
    public static synchronized long[] read() {
        return new long[]{leaves, lastLeaveAt};
    }
}
