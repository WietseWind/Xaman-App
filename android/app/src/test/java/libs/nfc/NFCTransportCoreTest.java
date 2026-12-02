package libs.nfc;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.nfc.*'
 *
 * These run the session code of the Android module itself (NFCTransportCore) with a fake host: a UI
 * thread that the test steps through, a reader that writes down its calls, a Tangem state that the test
 * sets, and tags that can throw. What they cannot show is the Android side of the calls (the NFC
 * service, the real activity): NFCTransportModule is the adapter for that, and it needs a phone.
 */
public class NFCTransportCoreTest {
    /* Fakes ==================================================================== */

    private static class TangemLike {
        @SuppressWarnings("unused")
        private boolean sessionStarted;
    }

    private static class FakeHost implements NFCTransportCore.Host {
        final List<Runnable> ui = new ArrayList<>();
        final List<Runnable> later = new ArrayList<>();
        final List<String> reader = new ArrayList<>();
        final List<Map<String, Object>> events = new ArrayList<>();
        final TangemLike tangem = new TangemLike();
        boolean resumed = true;
        boolean listener = false;
        boolean tangemUnknown = false;
        RuntimeException enableThrows;
        // the calls of the Tangem state: a test can change the state at the n-th call
        int otherCalls = 0;
        int tangemFromCall = -1;

        @Override
        public synchronized NFCTransportOtherSession otherSession() {
            otherCalls += 1;
            if (tangemFromCall >= 0 && otherCalls >= tangemFromCall) {
                tangem.sessionStarted = true;
            }
            return tangemUnknown ? NFCTransportOtherSession.unknown("test") : NFCTransportOtherSession.of(tangem);
        }

        @Override
        public synchronized void runOnUi(Runnable work) {
            ui.add(work);
        }

        @Override
        public synchronized void runOnUiLater(Runnable work, long delayMs) {
            assertEquals(NFCTransportCore.WATCH_MS, delayMs);
            later.add(work);
        }

        @Override
        public boolean isResumed() {
            return resumed;
        }

        @Override
        public String lifecycleName() {
            return resumed ? "RESUMED" : "BEFORE_RESUME";
        }

        @Override
        public void enableReaderMode(int flags) {
            if (enableThrows != null) {
                throw enableThrows;
            }
            reader.add("enable:" + flags);
        }

        @Override
        public void disableReaderMode() {
            reader.add("disable");
        }

        @Override
        public void setLifecycleListener(boolean on) {
            listener = on;
        }

        @Override
        public synchronized void emit(String type, Map<String, Object> event) {
            Map<String, Object> copy = new LinkedHashMap<>(event);
            copy.put("type", type);
            events.add(copy);
        }

        @Override
        public long now() {
            return System.nanoTime() / 1000000;
        }

        /** The UI thread does its work, in order. */
        void runUi() {
            while (true) {
                final Runnable next;
                synchronized (this) {
                    if (ui.isEmpty()) {
                        return;
                    }
                    next = ui.remove(0);
                }
                next.run();
            }
        }

        /** The time of one look at the Tangem state goes by. */
        void tick() {
            final List<Runnable> due;
            synchronized (this) {
                due = new ArrayList<>(later);
                later.clear();
            }
            for (Runnable work : due) {
                work.run();
            }
            runUi();
        }

        List<String> eventTypes() {
            List<String> out = new ArrayList<>();
            for (Map<String, Object> event : events) {
                out.add(event.get("type") + (event.containsKey("cause") ? ":" + event.get("cause") : ""));
            }
            return out;
        }
    }

    private static class FakeReply implements NFCTransportCore.Reply {
        Map<String, Object> value;
        NFCTransportFailure failure;
        int calls = 0;

        @Override
        public void resolve(Map<String, Object> v) {
            calls += 1;
            value = v;
        }

        @Override
        public void reject(NFCTransportFailure f) {
            calls += 1;
            failure = f;
        }

        String code() {
            return failure != null ? failure.code : null;
        }
    }

    /** A tag. `outOfDate`: every call throws what Android 13 and later throw for a tag of an earlier discovery. */
    private static class FakeLink implements NFCTransportCore.IsoLink {
        final List<String> calls = new ArrayList<>();
        boolean connected = false;
        boolean outOfDate = false;
        Exception transceiveThrows;
        byte[] response = new byte[]{(byte) 0x90, 0x00};
        int max = 65279;
        int timeout = -1;
        CountDownLatch hold;
        CountDownLatch entered = new CountDownLatch(1);

        private void check() {
            if (outOfDate) {
                throw new SecurityException("Permission Denial: Tag ( ID: 04 A1 B2 ) is out of date");
            }
        }

        @Override
        public boolean isConnected() {
            calls.add("isConnected");
            check();
            return connected;
        }

        @Override
        public void connect() {
            calls.add("connect");
            check();
            connected = true;
        }

        @Override
        public void close() {
            calls.add("close");
            check();
            connected = false;
        }

        @Override
        public void setTimeout(int ms) {
            calls.add("setTimeout");
            check();
            timeout = ms;
        }

        @Override
        public int maxTransceiveLength() {
            check();
            return max;
        }

        @Override
        public boolean extendedLengthSupported() {
            check();
            return true;
        }

        @Override
        public byte[] transceive(byte[] apdu) throws Exception {
            calls.add("transceive");
            check();
            entered.countDown();
            if (hold != null) {
                hold.await(5, TimeUnit.SECONDS);
            }
            if (transceiveThrows != null) {
                throw transceiveThrows;
            }
            return response;
        }
    }

    private static final String SELECT = "00A4040008A000000812010208";
    private static final int FLAGS = 387;

    private FakeHost host;
    private NFCTransportCore core;

    @Before
    public void setUp() {
        host = new FakeHost();
        core = new NFCTransportCore(host);
    }

    private FakeReply start() {
        return start(10000, 3000);
    }

    private FakeReply start(int timeout, int syncTimeout) {
        FakeReply reply = new FakeReply();
        core.start(FLAGS, timeout, syncTimeout, () -> null, reply);
        return reply;
    }

    private FakeLink tag() {
        FakeLink link = new FakeLink();
        core.tagDiscovered(new Object(), link, () -> info("iso7816"));
        return link;
    }

    private static Map<String, Object> info(String type) {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("type", type);
        info.put("uid", "04A1B2C3D4E5F6");
        return info;
    }

    private Map<String, Object> status() {
        return core.status(true, true);
    }

    private static String code(Object result) {
        return result instanceof NFCTransportFailure ? ((NFCTransportFailure) result).code : "OK " + result;
    }

    /* Start ==================================================================== */

    @Test
    public void aStartSwitchesReaderModeOnOnTheUiThreadAndThenAnswers() {
        FakeReply reply = start();
        // nothing before the UI thread ran
        assertEquals(0, reply.calls);
        assertTrue(host.reader.isEmpty());
        assertFalse(host.listener);

        host.runUi();
        // off, then on: a card that stayed on the phone is found again
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS), host.reader);
        assertTrue(host.listener);
        assertEquals(1, reply.calls);
        assertEquals(1, reply.value.get("sessionId"));
        assertEquals(true, status().get("sessionActive"));
        assertEquals(1, status().get("sessionId"));
        assertEquals("RESUMED", status().get("lifecycle"));
        assertTrue(host.events.isEmpty());
    }

    @Test
    public void aSecondStartIsRefusedAndTheDeviceIsAskedAfterTheSessionChecks() {
        start();
        host.runUi();
        FakeReply second = new FakeReply();
        core.start(FLAGS, 10000, 3000, () -> {
            throw new AssertionError("the device check must not run for a second session");
        }, second);
        assertEquals("SESSION_ACTIVE", second.code());

        core.end(NFCTransportSessionEnd.APP, null);
        host.runUi();
        FakeReply blocked = new FakeReply();
        core.start(FLAGS, 10000, 3000, () -> NFCTransportFailure.of("NOT_ENABLED", "NFC is switched off", "start"), blocked);
        assertEquals("NOT_ENABLED", blocked.code());
        assertEquals(false, status().get("sessionActive"));

        // a device check that throws is a failure, not a crash
        FakeReply thrown = new FakeReply();
        core.start(FLAGS, 10000, 3000, () -> {
            throw new SecurityException("x");
        }, thrown);
        assertEquals("NATIVE_ERROR", thrown.code());
        assertEquals("java.lang.SecurityException", thrown.failure.facts.get("exception"));
    }

    @Test
    public void aStartWhoseSessionEndedBeforeTheUiThreadRanStartsNothing() {
        FakeReply reply = start();
        assertTrue(core.end(NFCTransportSessionEnd.APP, null));
        host.runUi();

        assertEquals("NO_SESSION", reply.code());
        assertEquals(1, reply.calls);
        assertTrue(host.reader.toString(), host.reader.isEmpty());
        assertFalse(host.listener);
        // JS knows no session yet: the answer of the start tells the end, there is no event
        assertTrue(host.events.isEmpty());
        // nothing looks at the Tangem state for a session that is no more
        assertTrue(host.later.isEmpty());

        // the next start works
        FakeReply next = start();
        host.runUi();
        assertEquals(2, next.value.get("sessionId"));
    }

    @Test
    public void aStartWhileTheAppIsNotInFrontIsRefused() {
        host.resumed = false;
        FakeReply reply = start();
        host.runUi();

        assertEquals("NO_ACTIVITY", reply.code());
        assertEquals("BEFORE_RESUME", reply.failure.facts.get("lifecycle"));
        assertTrue(host.reader.isEmpty());
        assertFalse(host.listener);
        assertEquals(false, status().get("sessionActive"));
        // a start that failed sends no sessionEnded
        assertTrue(host.events.isEmpty());

        host.resumed = true;
        FakeReply next = start();
        host.runUi();
        assertNull(next.failure);
    }

    @Test
    public void readerModeThatDoesNotStartIsAFailureOfTheStart() {
        host.enableThrows = new IllegalStateException("no activity");
        FakeReply reply = start();
        host.runUi();
        assertEquals("NATIVE_ERROR", reply.code());
        assertEquals("java.lang.IllegalStateException", reply.failure.facts.get("exception"));
        assertEquals(false, status().get("sessionActive"));
        assertFalse(host.listener);
    }

    @Test
    public void aHostThatThrowsOnTheUiThreadIsAFailureOfTheStartNotACrash() {
        FakeHost broken = new FakeHost() {
            @Override
            public void setLifecycleListener(boolean on) {
                throw new IllegalStateException("React Native is gone");
            }
        };
        NFCTransportCore brokenCore = new NFCTransportCore(broken);
        FakeReply reply = new FakeReply();
        brokenCore.start(FLAGS, 10000, 3000, () -> null, reply);
        // must not throw
        broken.runUi();

        assertEquals("NATIVE_ERROR", reply.code());
        assertEquals("java.lang.IllegalStateException", reply.failure.facts.get("exception"));
        assertEquals(1, reply.calls);
        assertEquals(false, brokenCore.status(true, true).get("sessionActive"));
        // reader mode that was switched on is switched off again
        assertEquals("disable", broken.reader.get(broken.reader.size() - 1));
    }

    /* The Tangem SDK ==================================================================== */

    @Test
    public void noStartWhileTheTangemSdkHasTheReader() {
        host.tangem.sessionStarted = true;
        FakeReply reply = start();
        assertEquals("OTHER_SESSION_ACTIVE", reply.code());
        assertEquals("sessionStarted", reply.failure.facts.get("otherSessionDetail"));
        host.runUi();
        assertTrue(host.reader.isEmpty());
    }

    @Test
    public void theTangemStateIsAskedAgainOnTheUiThreadBeforeReaderModeGoesOn() {
        // not at the call, but when the UI thread gets to it: the Tangem flow started in between
        FakeReply reply = start();
        host.tangem.sessionStarted = true;
        host.runUi();

        assertEquals("OTHER_SESSION_ACTIVE", reply.code());
        assertTrue("reader mode must not be touched: " + host.reader, host.reader.isEmpty());
        assertFalse(host.listener);
        assertEquals(false, status().get("sessionActive"));
    }

    @Test
    public void anEndWhileTheTangemSdkHasTheReaderLeavesReaderModeAndTheTagAlone() {
        start();
        host.runUi();
        FakeLink link = tag();
        host.reader.clear();
        link.calls.clear();

        // the Tangem flow starts: its reader mode takes the place of this one. The feature cleans up.
        host.tangem.sessionStarted = true;
        assertTrue(core.end(NFCTransportSessionEnd.APP, null));
        host.runUi();

        assertTrue("reader mode must stay on for the Tangem prompt: " + host.reader, host.reader.isEmpty());
        // the Tangem SDK has the card: close() would reset its connection (Android 8 to 12)
        assertFalse("the tag must not be closed: " + link.calls, link.calls.contains("close"));
        assertFalse(host.listener);
        assertEquals("sessionEnded:otherSession", host.eventTypes().get(host.eventTypes().size() - 1));
        assertEquals(false, status().get("tagConnected"));
    }

    @Test
    public void theSameForTheAppThatGoesToTheBackgroundAndForAReload() {
        for (String cause : new String[]{NFCTransportSessionEnd.BACKGROUND, NFCTransportSessionEnd.APP}) {
            setUp();
            start();
            host.runUi();
            FakeLink link = tag();
            host.reader.clear();
            host.tangem.sessionStarted = true;
            core.end(cause, null);
            host.runUi();
            assertTrue(cause, host.reader.isEmpty());
            assertFalse(cause, link.calls.contains("close"));
        }
    }

    @Test
    public void anEndWithoutATangemSessionSwitchesReaderModeOffAndClosesTheTag() {
        start();
        host.runUi();
        FakeLink link = tag();
        host.reader.clear();

        core.end(NFCTransportSessionEnd.APP, null);
        // the event is sent before end() returns: JS has it before the answer of endSession
        assertEquals("sessionEnded:app", host.eventTypes().get(host.eventTypes().size() - 1));
        assertTrue(link.calls.contains("close"));
        host.runUi();
        assertEquals(Arrays.asList("disable"), host.reader);
        assertFalse(host.listener);
        assertFalse(core.end(NFCTransportSessionEnd.APP, null));
    }

    @Test
    public void anUnknownTangemStateSwitchesReaderModeOff() {
        start();
        host.runUi();
        host.reader.clear();
        host.tangemUnknown = true;
        core.end(NFCTransportSessionEnd.APP, null);
        host.runUi();
        assertEquals(Arrays.asList("disable"), host.reader);
    }

    @Test
    public void anOpenSessionSeesATangemSessionByItself() {
        start();
        host.runUi();
        FakeLink link = tag();
        host.reader.clear();
        link.calls.clear();

        // no Tangem session: the look goes on
        host.tick();
        host.tick();
        assertEquals(true, status().get("sessionActive"));
        assertEquals(1, host.later.size());

        // the Tangem flow starts and nothing calls this module
        host.tangem.sessionStarted = true;
        host.tick();
        assertEquals("sessionEnded:otherSession", host.eventTypes().get(host.eventTypes().size() - 1));
        assertTrue(host.reader.isEmpty());
        assertFalse(link.calls.contains("close"));
        assertFalse(host.listener);

        // the Tangem flow stops (it switches reader mode off itself): no session here, and no look any more
        host.tangem.sessionStarted = false;
        host.tick();
        assertTrue(host.later.isEmpty());
        assertEquals(false, status().get("sessionActive"));

        // the next session of this module starts
        FakeReply next = start();
        host.runUi();
        assertNull(next.failure);
    }

    @Test
    public void theLookStopsWithTheSession() {
        start();
        host.runUi();
        core.end(NFCTransportSessionEnd.APP, null);
        host.runUi();
        host.tick();
        assertTrue(host.later.isEmpty());
    }

    @Test
    public void theStatusEndsTheSessionWhenTheTangemSdkTookTheReader() {
        start();
        host.runUi();
        host.reader.clear();
        host.tangem.sessionStarted = true;

        Map<String, Object> status = status();
        assertEquals(false, status.get("sessionActive"));
        assertNull(status.get("sessionId"));
        assertEquals("tangem", status.get("otherSession"));
        assertEquals("sessionEnded:otherSession", host.eventTypes().get(0));
        host.runUi();
        assertTrue(host.reader.isEmpty());
    }

    @Test
    public void everyCallOfAPreemptedSessionEndsItWithoutTouchingTheReader() {
        start();
        host.runUi();
        FakeLink link = tag();
        host.reader.clear();
        link.calls.clear();
        host.tangem.sessionStarted = true;

        assertEquals("OTHER_SESSION_ACTIVE", code(core.exchange(SELECT, false)));
        assertTrue(link.calls.toString(), link.calls.isEmpty());
        assertEquals("NO_SESSION", code(core.exchange(SELECT, true)));
        assertEquals("NO_SESSION", code(core.tagFor("ndefRead")));
        FakeReply restart = new FakeReply();
        core.restartPolling(restart);
        assertEquals("NO_SESSION", restart.code());
        host.runUi();
        assertTrue(host.reader.isEmpty());
    }

    /* Start and end close together ==================================================================== */

    @Test
    public void anEndAndAStartCloseTogetherGiveReaderModeToTheNewSession() {
        start();
        host.runUi();
        host.reader.clear();

        // both before the UI thread runs
        core.end(NFCTransportSessionEnd.APP, null);
        FakeReply second = start();
        host.runUi();

        // the reader mode of session 1 off, then off-and-on for session 2
        assertEquals(Arrays.asList("disable", "disable", "enable:" + FLAGS), host.reader);
        assertTrue(host.listener);
        assertEquals(2, second.value.get("sessionId"));
        assertEquals(1, second.calls);
        assertEquals(Arrays.asList("sessionEnded:app"), host.eventTypes());
        assertEquals(1, host.events.get(0).get("sessionId"));
    }

    @Test
    public void aFailedStartAfterAnEndLeavesNothingOfTheEarlierSession() {
        start();
        host.runUi();
        host.reader.clear();

        core.end(NFCTransportSessionEnd.APP, null);
        FakeReply second = start();
        host.resumed = false;
        host.runUi();

        assertEquals("NO_ACTIVITY", second.code());
        assertEquals(Arrays.asList("disable"), host.reader);
        assertFalse(host.listener);
        assertEquals(false, status().get("sessionActive"));
    }

    @Test
    public void aStartAndAnEndAndAStartBeforeTheUiThreadRuns() {
        FakeReply first = start();
        core.end(NFCTransportSessionEnd.APP, null);
        FakeReply second = start();
        host.runUi();

        // the first start gets its answer too, one time
        assertEquals("NO_SESSION", first.code());
        assertEquals(1, first.calls);
        assertEquals(1, second.calls);
        assertEquals(2, second.value.get("sessionId"));
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS), host.reader);
        assertTrue(host.listener);
        assertTrue(host.events.isEmpty());
    }

    /* Tag ==================================================================== */

    @Test
    public void aTagIsConnectedAndReported() {
        start(8000, 3000);
        host.runUi();
        FakeLink link = tag();

        assertEquals(Arrays.asList("connect", "setTimeout"), link.calls);
        assertEquals(8000, link.timeout);
        assertEquals(Arrays.asList("tagFound"), host.eventTypes());
        assertEquals("iso7816", ((Map<?, ?>) host.events.get(0).get("tag")).get("type"));
        Map<String, Object> status = status();
        assertEquals(true, status.get("tagConnected"));
        assertEquals(true, status.get("tagAvailable"));
        assertEquals("04A1B2C3D4E5F6", ((Map<?, ?>) status.get("tag")).get("uid"));
    }

    @Test
    public void aTagWithoutIsoDepIsATagWithoutCommands() {
        start();
        host.runUi();
        core.tagDiscovered(new Object(), null, () -> info("mifare"));
        assertEquals(true, status().get("tagConnected"));
        assertEquals(true, status().get("tagAvailable"));
        assertEquals("TAG_NOT_SUPPORTED", code(core.exchange(SELECT, false)));
        assertTrue(core.tagFor("ndefRead") != null && !(core.tagFor("ndefRead") instanceof NFCTransportFailure));
    }

    @Test
    public void aTagThatThrowsWhenItIsFoundIsAnEventNotACrash() {
        start();
        host.runUi();

        FakeLink dead = new FakeLink();
        dead.outOfDate = true;
        core.tagDiscovered(new Object(), dead, () -> info("iso7816"));
        assertEquals(Arrays.asList("tagConnectFailed"), host.eventTypes());
        Map<?, ?> error = (Map<?, ?>) host.events.get(0).get("error");
        assertEquals("NATIVE_ERROR", error.get("code"));
        assertEquals("connect", ((Map<?, ?>) error.get("userInfo")).get("stage"));
        assertEquals("java.lang.SecurityException", ((Map<?, ?>) error.get("userInfo")).get("exception"));
        assertEquals(false, status().get("tagConnected"));

        // the tag information asks the NFC service too
        FakeLink link = new FakeLink();
        core.tagDiscovered(new Object(), link, () -> {
            throw new SecurityException("Tag is out of date");
        });
        assertEquals("tagConnectFailed", host.eventTypes().get(1));
        assertEquals("describe", ((Map<?, ?>) ((Map<?, ?>) host.events.get(1).get("error")).get("userInfo")).get("stage"));
        assertTrue(link.calls.contains("close"));
        assertEquals(false, status().get("tagConnected"));
    }

    @Test
    public void noTagWithoutASessionAndNoTagOfASessionThatEnded() {
        core.tagDiscovered(new Object(), new FakeLink(), () -> info("iso7816"));
        assertTrue(host.events.isEmpty());

        start();
        host.runUi();
        core.end(NFCTransportSessionEnd.APP, null);
        FakeLink late = new FakeLink();
        core.tagDiscovered(new Object(), late, () -> info("iso7816"));
        assertEquals(Arrays.asList("sessionEnded:app"), host.eventTypes());
        assertTrue(late.calls.isEmpty());
    }

    /* The crash path of Android 13 and later: a tag that is out of date ============================================ */

    @Test
    public void theStatusOfATagThatIsOutOfDateDoesNotThrow() {
        start();
        host.runUi();
        FakeLink link = tag();

        // the card is taken away during an exchange: that failure is a value
        link.transceiveThrows = new IOException("Transceive failed");
        assertEquals("NATIVE_ERROR", code(core.exchange(SELECT, false)));
        // the tag stays stored, and from now on the tag object throws for every call
        link.outOfDate = true;

        // JS calls waitForTag(), isSupported(), isEnabled() or the status poll: all of them are the status
        Map<String, Object> status = status();
        assertEquals(true, status.get("sessionActive"));
        assertEquals(false, status.get("tagAvailable"));
        // a tag that throws is gone: it is released
        assertEquals(false, status.get("tagConnected"));
        assertNull(status.get("tag"));
        assertEquals("NO_TAG", code(core.exchange(SELECT, false)));

        // and again, with nothing stored
        assertEquals(false, status().get("tagConnected"));
    }

    @Test
    public void everyCallWithATagThatIsOutOfDateGivesAValue() {
        start();
        host.runUi();
        FakeLink link = tag();
        link.outOfDate = true;

        Object exchange = core.exchange(SELECT, false);
        assertEquals("NATIVE_ERROR", code(exchange));
        assertEquals("java.lang.SecurityException", ((NFCTransportFailure) exchange).facts.get("exception"));
        assertEquals("transceive", ((NFCTransportFailure) exchange).facts.get("stage"));
        assertEquals("NATIVE_ERROR", code(core.exchange(SELECT, true)));

        // the NDEF calls close and open the ISO-DEP connection
        core.closeIsoForNdef();
        core.reconnectIsoAfterNdef();

        // restartPolling and the end of the session close it
        FakeReply restart = new FakeReply();
        core.restartPolling(restart);
        host.runUi();
        assertNull(restart.failure);

        FakeLink again = tag();
        again.outOfDate = true;
        assertTrue(core.end(NFCTransportSessionEnd.APP, null));
        host.runUi();
        assertEquals("sessionEnded:app", host.eventTypes().get(host.eventTypes().size() - 1));
    }

    @Test
    public void aNewTagAfterATagThatIsOutOfDate() {
        start();
        host.runUi();
        FakeLink old = tag();
        old.outOfDate = true;
        FakeLink next = tag();
        assertEquals(true, status().get("tagAvailable"));
        assertTrue(code(core.exchange(SELECT, false)).startsWith("OK "));
        assertTrue(next.calls.contains("transceive"));
    }

    /* Exchange ==================================================================== */

    @Test
    public void anExchangeGivesDataAndStatusWordAsHex() {
        start(7000, 3000);
        host.runUi();
        FakeLink link = tag();
        link.response = new byte[302];
        link.response[300] = (byte) 0x90;

        Object result = core.exchange(SELECT, false);
        assertTrue(result instanceof String);
        assertEquals(604, ((String) result).length());
        assertTrue(((String) result).endsWith("9000"));
        // the long time limit for the asynchronous call
        assertEquals(7000, link.timeout);
    }

    @Test
    public void theChecksOfAnExchangeInTheirOrder() {
        assertEquals("INVALID_APDU", code(core.exchange("00A404", false)));
        assertEquals("INVALID_APDU", code(core.exchange(null, true)));
        assertEquals("NO_SESSION", code(core.exchange(SELECT, false)));
        start();
        host.runUi();
        assertEquals("INVALID_APDU", code(core.exchange("zz", false)));
        assertEquals("NO_TAG", code(core.exchange(SELECT, false)));

        FakeLink link = tag();
        link.max = 12;
        Object tooLong = core.exchange(SELECT, false);
        assertEquals("APDU_TOO_LONG", code(tooLong));
        assertEquals(13, ((NFCTransportFailure) tooLong).facts.get("length"));
        assertEquals(12, ((NFCTransportFailure) tooLong).facts.get("maxTransceiveLength"));
        assertFalse(link.calls.contains("transceive"));

        link.max = 65279;
        link.response = new byte[]{0x6A};
        assertEquals("NATIVE_ERROR", code(core.exchange(SELECT, false)));
        link.response = null;
        assertEquals("NATIVE_ERROR", code(core.exchange(SELECT, false)));
    }

    @Test
    public void aFailedExchangeTellsTheTimeItTookAndItsLimit() {
        start(5000, 2000);
        host.runUi();
        FakeLink link = tag();
        link.transceiveThrows = new IOException("Transceive failed");

        NFCTransportFailure async = (NFCTransportFailure) core.exchange(SELECT, false);
        assertEquals("java.io.IOException", async.facts.get("exception"));
        assertEquals(5000, async.facts.get("timeoutMs"));
        assertEquals(false, async.facts.get("blocking"));
        assertTrue(((Integer) async.facts.get("elapsedMs")) < 1000);

        NFCTransportFailure blocking = (NFCTransportFailure) core.exchange(SELECT, true);
        assertEquals(true, blocking.facts.get("blocking"));
        // the short limit, less what the wait took
        int limit = (Integer) blocking.facts.get("timeoutMs");
        assertTrue("limit " + limit, limit <= 2000 && limit > 1800);
        assertTrue(link.timeout <= 2000 && link.timeout > 1800);

        // the tag stays the tag of the session: JS decides what the failure means
        assertEquals(true, status().get("tagConnected"));
    }

    @Test
    public void theBlockingCallDoesNotWaitLongerThanItsLimitForAnotherExchange() throws Exception {
        start(60000, 300);
        host.runUi();
        final FakeLink link = tag();
        link.hold = new CountDownLatch(1);

        // an asynchronous exchange holds the tag
        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(2, TimeUnit.SECONDS));

        long started = System.nanoTime();
        Object blocked = core.exchange(SELECT, true);
        long took = (System.nanoTime() - started) / 1000000;

        assertEquals("SYNC_TIMEOUT", code(blocked));
        assertEquals(300, ((NFCTransportFailure) blocked).facts.get("timeoutMs"));
        assertTrue("waited " + took + " ms", took >= 280 && took < 1500);

        link.hold.countDown();
        busy.join(3000);
        assertTrue(code(first.get()).startsWith("OK "));
    }

    @Test
    public void theBlockingCallGivesTheExchangeOnlyTheTimeThatIsLeft() throws Exception {
        start(60000, 2000);
        host.runUi();
        final FakeLink link = tag();
        link.hold = new CountDownLatch(1);

        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(2, TimeUnit.SECONDS));
        // the first exchange ends after 400 ms
        new Thread(() -> {
            try {
                Thread.sleep(400);
            } catch (InterruptedException e) {
                // the test ends
            }
            link.hold.countDown();
        }).start();

        Object second = core.exchange(SELECT, true);
        busy.join(3000);
        assertTrue(code(second), code(second).startsWith("OK "));
        // 2000 for the wait and the exchange together: about 1600 were left for the exchange
        assertTrue("timeout " + link.timeout, link.timeout <= 1650 && link.timeout >= 1000);
    }

    @Test
    public void anExchangeThatWaitedDoesNotOpenATagThatWasReleasedMeanwhile() throws Exception {
        start(60000, 3000);
        host.runUi();
        final FakeLink link = tag();
        link.hold = new CountDownLatch(1);

        final AtomicReference<Object> first = new AtomicReference<>();
        Thread busy = new Thread(() -> first.set(core.exchange(SELECT, false)));
        busy.start();
        assertTrue(link.entered.await(2, TimeUnit.SECONDS));

        // a second exchange has the tag in its hand and waits for the first
        final AtomicReference<Object> second = new AtomicReference<>();
        Thread waiting = new Thread(() -> second.set(core.exchange(SELECT, false)));
        waiting.start();
        Thread.sleep(150);

        // polling starts again: the tag is released and closed
        FakeReply restart = new FakeReply();
        core.restartPolling(restart);
        link.calls.clear();
        link.transceiveThrows = new IOException("closed");
        link.hold.countDown();
        busy.join(3000);
        waiting.join(3000);

        assertEquals("NO_TAG", code(second.get()));
        assertFalse("a released tag must not be connected again: " + link.calls, link.calls.contains("connect"));
        assertFalse(link.calls.contains("transceive"));
    }

    /* Polling ==================================================================== */

    @Test
    public void restartPollingSwitchesReaderModeOffAndOn() {
        start();
        host.runUi();
        FakeLink link = tag();
        host.reader.clear();

        FakeReply reply = new FakeReply();
        core.restartPolling(reply);
        assertTrue(link.calls.contains("close"));
        assertEquals(false, status().get("tagConnected"));
        host.runUi();
        assertEquals(Arrays.asList("disable", "enable:" + FLAGS), host.reader);
        assertNotNull(reply.value);
        assertTrue(host.listener);
    }

    @Test
    public void restartPollingOfASessionThatEndedTouchesNothing() {
        FakeReply none = new FakeReply();
        core.restartPolling(none);
        assertEquals("NO_SESSION", none.code());

        start();
        host.runUi();
        host.reader.clear();
        FakeReply reply = new FakeReply();
        core.restartPolling(reply);
        core.end(NFCTransportSessionEnd.APP, null);
        host.runUi();
        assertEquals("NO_SESSION", reply.code());
        // only the "off" of the end
        assertEquals(Arrays.asList("disable"), host.reader);
    }

    @Test
    public void restartPollingWhenTheTangemSdkTookTheReaderOnTheWayToTheUiThread() {
        start();
        host.runUi();
        host.reader.clear();
        FakeReply reply = new FakeReply();
        core.restartPolling(reply);
        host.tangem.sessionStarted = true;
        host.runUi();
        assertEquals("OTHER_SESSION_ACTIVE", reply.code());
        assertTrue(host.reader.toString(), host.reader.isEmpty());
        assertEquals("sessionEnded:otherSession", host.eventTypes().get(host.eventTypes().size() - 1));
    }

    /* NDEF ==================================================================== */

    @Test
    public void afterAnNdefCallTheTagIsAvailableAgain() {
        start(9000, 3000);
        host.runUi();
        FakeLink link = tag();
        link.calls.clear();

        core.closeIsoForNdef();
        assertFalse(link.connected);
        core.reconnectIsoAfterNdef();
        assertTrue(link.connected);
        assertEquals(9000, link.timeout);
        // as on iOS: the next waitForTag gives this tag at once
        assertEquals(true, status().get("tagAvailable"));
        assertTrue(code(core.exchange(SELECT, false)).startsWith("OK "));
    }

    @Test
    public void aTagThatLeftDuringAnNdefCallIsNotAvailable() {
        start();
        host.runUi();
        FakeLink link = tag();
        core.closeIsoForNdef();
        link.outOfDate = true;
        core.reconnectIsoAfterNdef();
        assertEquals(false, status().get("tagAvailable"));
    }

    @Test
    public void theTagForAnNdefCall() {
        assertEquals("NO_SESSION", code(core.tagFor("ndefRead")));
        start();
        host.runUi();
        Object none = core.tagFor("ndefWrite");
        assertEquals("NO_TAG", code(none));
        assertEquals("ndefWrite", ((NFCTransportFailure) none).facts.get("stage"));
        Object found = new Object();
        core.tagDiscovered(found, null, () -> info("unknown"));
        assertTrue(core.tagFor("ndefRead") == found);
    }
}
