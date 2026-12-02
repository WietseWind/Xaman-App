package libs.security.authentication.Passkey;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.security.authentication.Passkey.PasskeyRequestSlotTest'
 * The one open request of the passkey module: answered once, also when the module ends it, and a late answer of
 * the system never reaches JS or a newer request.
 */
public class PasskeyRequestSlotTest {
    /** Records what JS would get. */
    private static final class Recorder implements PasskeyRequestSlot.Answer {
        final List<String> answers = new ArrayList<>();

        @Override
        public void resolve(String response) {
            answers.add("resolve " + response);
        }

        @Override
        public void reject(String code, String message, Object raw) {
            answers.add("reject " + code + " | " + message + " | " + raw);
        }
    }

    @Test
    public void oneRequestAtATime() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder first = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(first);
        assertNotNull(pending);
        assertSame(pending, slot.current());
        // IN_PROGRESS for a second request while the first is open
        assertNull(slot.begin(new Recorder()));

        assertTrue(slot.resolve(pending, "{}"));
        assertNull(slot.current());
        assertEquals(1, first.answers.size());
        assertEquals("resolve {}", first.answers.get(0));
        // free again
        assertNotNull(slot.begin(new Recorder()));
    }

    @Test
    public void aRequestIsAnsweredOnce() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);

        assertTrue(slot.reject(pending, "CANCELLED", "closed", "raw"));
        assertFalse(slot.reject(pending, "FAILED", "again", null));
        assertFalse(slot.resolve(pending, "{}"));
        assertTrue(pending.isSettled());
        assertEquals(1, recorder.answers.size());
        assertEquals("reject CANCELLED | closed | raw", recorder.answers.get(0));
    }

    @Test
    public void theModuleEndsARequestTheSystemAnswers() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);

        assertSame(pending, slot.markEnding("TIMED_OUT", "No answer within the time limit"));
        // asked once only
        assertNull(slot.markEnding("CANCELLED", "again"));
        // the system answers with its own error: JS gets the end the module asked for, with the raw values
        assertTrue(slot.reject(pending, "CANCELLED", "android…TYPE_USER_CANCELED", "raw"));
        assertEquals("reject TIMED_OUT | No answer within the time limit | raw", recorder.answers.get(0));
        // the forced end that was planned finds a request with its answer
        assertFalse(slot.reject(pending, "TIMED_OUT", "No answer within the time limit", null));
        assertEquals(1, recorder.answers.size());
        assertNull(slot.current());
    }

    @Test
    public void theModuleEndsARequestTheSystemNeverAnswers() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);

        assertSame(pending, slot.markEnding("CANCELLED", "Cancelled by the app"));
        // no answer of the system: the forced end
        assertTrue(slot.reject(pending, "CANCELLED", "Cancelled by the app", null));
        assertEquals("reject CANCELLED | Cancelled by the app | null", recorder.answers.get(0));
        assertNull(slot.current());

        // the next request works, and a late answer of the old one does not reach JS or the new request
        Recorder next = new Recorder();
        PasskeyRequestSlot.Pending newer = slot.begin(next);
        assertNotNull(newer);
        assertFalse(slot.resolve(pending, "{\"late\":true}"));
        assertFalse(slot.reject(pending, "FAILED", "late", null));
        assertSame(newer, slot.current());
        assertEquals(1, recorder.answers.size());
        assertEquals(0, next.answers.size());
        assertTrue(slot.resolve(newer, "{}"));
        assertEquals("resolve {}", next.answers.get(0));
    }

    @Test
    public void aResultThatComesBeforeTheForcedEndIsKept() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        Recorder recorder = new Recorder();
        PasskeyRequestSlot.Pending pending = slot.begin(recorder);

        slot.markEnding("CANCELLED", "Cancelled by the app");
        // the user ended the sheet with a passkey in the same moment: the result is not thrown away
        assertTrue(slot.resolve(pending, "{\"id\":\"x\"}"));
        assertFalse(slot.reject(pending, "CANCELLED", "Cancelled by the app", null));
        assertEquals(1, recorder.answers.size());
        assertEquals("resolve {\"id\":\"x\"}", recorder.answers.get(0));
    }

    @Test
    public void nothingToEndWhenNothingIsOpen() {
        PasskeyRequestSlot slot = new PasskeyRequestSlot();
        assertNull(slot.markEnding("CANCELLED", "x"));
        PasskeyRequestSlot.Pending pending = slot.begin(new Recorder());
        slot.resolve(pending, "{}");
        assertNull(slot.markEnding("CANCELLED", "x"));
    }
}
