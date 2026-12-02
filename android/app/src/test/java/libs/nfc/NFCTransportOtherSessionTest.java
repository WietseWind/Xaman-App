package libs.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'
 * The objects here have the field of the real RNTangemSdkModule (a private Kotlin `var sessionStarted`
 * is a private boolean field). That the real class in a Release build has it is checked on a device:
 * docs/nfc-transport.md.
 */
public class NFCTransportOtherSessionTest {
    private static class TangemLike {
        @SuppressWarnings("unused")
        private boolean sessionStarted;

        TangemLike(boolean sessionStarted) {
            this.sessionStarted = sessionStarted;
        }
    }

    private static class Renamed {
        @SuppressWarnings("unused")
        private boolean a = true;
    }

    private static class OtherType {
        @SuppressWarnings("unused")
        private String sessionStarted = "true";
    }

    @Test
    public void noModuleIsNoSession() {
        NFCTransportOtherSession state = NFCTransportOtherSession.of(null);
        assertEquals("none", state.state);
        assertEquals("moduleNotLoaded", state.detail);
        assertFalse(state.isTangem());
    }

    @Test
    public void sessionStartedIsTangem() {
        NFCTransportOtherSession state = NFCTransportOtherSession.of(new TangemLike(true));
        assertEquals("tangem", state.state);
        assertEquals("sessionStarted", state.detail);
        assertTrue(state.isTangem());
    }

    @Test
    public void sessionNotStartedIsNone() {
        NFCTransportOtherSession state = NFCTransportOtherSession.of(new TangemLike(false));
        assertEquals("none", state.state);
        assertEquals("sessionNotStarted", state.detail);
        assertFalse(state.isTangem());
    }

    @Test
    public void theStateFollowsTheField() {
        TangemLike module = new TangemLike(false);
        assertFalse(NFCTransportOtherSession.of(module).isTangem());
        module.sessionStarted = true;
        assertTrue(NFCTransportOtherSession.of(module).isTangem());
        module.sessionStarted = false;
        assertFalse(NFCTransportOtherSession.of(module).isTangem());
    }

    @Test
    public void aFieldThatIsNotThereIsUnknownAndNeverTangem() {
        NFCTransportOtherSession renamed = NFCTransportOtherSession.of(new Renamed());
        assertEquals("unknown", renamed.state);
        assertEquals("fieldNotFound", renamed.detail);
        assertFalse(renamed.isTangem());

        NFCTransportOtherSession otherType = NFCTransportOtherSession.of(new OtherType());
        assertEquals("unknown", otherType.state);
        assertEquals("fieldNotReadable", otherType.detail);
        assertFalse(otherType.isTangem());
    }

    @Test
    public void theNamesOfTheRealModule() {
        assertEquals("RNTangemSdk", NFCTransportOtherSession.TANGEM_MODULE_NAME);
        assertEquals("com.tangem.RNTangemSdk.RNTangemSdkModule", NFCTransportOtherSession.TANGEM_MODULE_CLASS);
        assertEquals("sessionStarted", NFCTransportOtherSession.TANGEM_MODULE_FIELD);
    }
}
