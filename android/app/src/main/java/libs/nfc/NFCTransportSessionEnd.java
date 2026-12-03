package libs.nfc;

import androidx.annotation.Nullable;

/**
 * What the end of a session of this module does to reader mode.
 *
 * Android has one reader mode for each activity. When the Tangem SDK has the reader (its reader mode took
 * the place of the one of this module), this module must leave reader mode as it is: switching it off
 * would take the reader away from the Tangem prompt. EVERY path that ends a session goes through here.
 * JVM tests: android/app/src/test/java/libs/nfc/NFCTransportSessionEndTest.java
 */
public final class NFCTransportSessionEnd {
    public static final String APP = "app";
    public static final String BACKGROUND = "background";
    public static final String OTHER_SESSION = "otherSession";
    // reader mode did not start again (restartPolling): the event has the failure
    public static final String FAILED = "failed";

    /** The cause that JS gets with the sessionEnded event. */
    public final String cause;
    /** False: the reader belongs to the Tangem SDK now, do not touch reader mode. */
    public final boolean disableReaderMode;

    private NFCTransportSessionEnd(String cause, boolean disableReaderMode) {
        this.cause = cause;
        this.disableReaderMode = disableReaderMode;
    }

    /**
     * @param requested why this module ends its session: app, background, otherSession or failed
     * @param other     the state of the Tangem session at this moment
     */
    public static NFCTransportSessionEnd of(String requested, @Nullable NFCTransportOtherSession other) {
        if (OTHER_SESSION.equals(requested) || (other != null && other.isTangem())) {
            return new NFCTransportSessionEnd(OTHER_SESSION, false);
        }
        return new NFCTransportSessionEnd(requested, true);
    }
}
