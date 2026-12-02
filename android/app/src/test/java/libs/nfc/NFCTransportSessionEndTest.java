package libs.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'
 *
 * Android has one reader mode for each activity. When the Tangem SDK has the reader, the end of a session
 * of this module (for any cause) must not switch reader mode off: the Tangem prompt would not find its card.
 */
public class NFCTransportSessionEndTest {
    private static class TangemLike {
        @SuppressWarnings("unused")
        private boolean sessionStarted;

        TangemLike(boolean sessionStarted) {
            this.sessionStarted = sessionStarted;
        }
    }

    private static final String[] CAUSES = {
            NFCTransportSessionEnd.APP, NFCTransportSessionEnd.BACKGROUND, NFCTransportSessionEnd.OTHER_SESSION,
    };

    @Test
    public void theTangemSdkHasTheReaderNoCauseSwitchesReaderModeOff() {
        NFCTransportOtherSession tangem = NFCTransportOtherSession.of(new TangemLike(true));
        assertTrue(tangem.isTangem());
        for (String cause : CAUSES) {
            NFCTransportSessionEnd end = NFCTransportSessionEnd.of(cause, tangem);
            assertFalse(cause, end.disableReaderMode);
            assertEquals(cause, "otherSession", end.cause);
        }
    }

    @Test
    public void noTangemSessionReaderModeGoesOffAndTheCauseStays() {
        NFCTransportOtherSession[] idle = {
                NFCTransportOtherSession.of(new TangemLike(false)),
                NFCTransportOtherSession.of(null),
                null,
        };
        for (NFCTransportOtherSession other : idle) {
            NFCTransportSessionEnd app = NFCTransportSessionEnd.of(NFCTransportSessionEnd.APP, other);
            assertTrue(app.disableReaderMode);
            assertEquals("app", app.cause);

            NFCTransportSessionEnd background = NFCTransportSessionEnd.of(NFCTransportSessionEnd.BACKGROUND, other);
            assertTrue(background.disableReaderMode);
            assertEquals("background", background.cause);
        }
    }

    @Test
    public void aSessionThatEndsBecauseOfTheOtherSessionNeverSwitchesReaderModeOff() {
        // the module saw the Tangem session at an earlier call; the state at this moment does not matter
        NFCTransportOtherSession[] any = {
                NFCTransportOtherSession.of(new TangemLike(false)),
                NFCTransportOtherSession.of(new TangemLike(true)),
                NFCTransportOtherSession.unknown("test"),
                null,
        };
        for (NFCTransportOtherSession other : any) {
            NFCTransportSessionEnd end = NFCTransportSessionEnd.of(NFCTransportSessionEnd.OTHER_SESSION, other);
            assertFalse(end.disableReaderMode);
            assertEquals("otherSession", end.cause);
        }
    }

    @Test
    public void anUnknownTangemStateSwitchesReaderModeOff() {
        // the look did not work: this module ends its own reader mode, as it must without a Tangem session
        NFCTransportSessionEnd end = NFCTransportSessionEnd.of(
                NFCTransportSessionEnd.APP, NFCTransportOtherSession.unknown("fieldNotFound"));
        assertTrue(end.disableReaderMode);
        assertEquals("app", end.cause);
    }

    @Test
    public void theOrderOfAScanThatStartsDuringASession() {
        // 1. this module has a session, no Tangem session: an end switches reader mode off
        TangemLike tangem = new TangemLike(false);
        assertTrue(NFCTransportSessionEnd.of(NFCTransportSessionEnd.APP, NFCTransportOtherSession.of(tangem)).disableReaderMode);

        // 2. the Tangem flow starts (its reader mode takes the place of this one); the feature cleans up
        //    and calls endSession: reader mode stays on for the Tangem prompt
        tangem.sessionStarted = true;
        NFCTransportSessionEnd cleanUp = NFCTransportSessionEnd.of(NFCTransportSessionEnd.APP, NFCTransportOtherSession.of(tangem));
        assertFalse(cleanUp.disableReaderMode);
        assertEquals("otherSession", cleanUp.cause);

        // 3. the same for the app that goes to the background and for a reload
        assertFalse(NFCTransportSessionEnd.of(NFCTransportSessionEnd.BACKGROUND, NFCTransportOtherSession.of(tangem)).disableReaderMode);

        // 4. the Tangem flow ended: the next session of this module ends as in 1
        tangem.sessionStarted = false;
        assertTrue(NFCTransportSessionEnd.of(NFCTransportSessionEnd.APP, NFCTransportOtherSession.of(tangem)).disableReaderMode);
    }
}
