package libs.nfc;

import androidx.annotation.Nullable;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/**
 * The session of the NFC transport: its state, the order of the reader mode calls, the exchange with a
 * tag and every failure path. Plain Java, no Android class: NFCTransportModule gives it the Android
 * parts through {@link Host} and {@link IsoLink}, and the JVM tests give it fakes
 * (android/app/src/test/java/libs/nfc/NFCTransportCoreTest.java).
 *
 * Rules that this class keeps:
 * - A call into the tag (IsoLink) can throw anything at any time (Android 13 and later throw a
 *   SecurityException for a tag that is out of date, also from isConnected()). No such exception leaves
 *   this class: it becomes a failure, or "the tag is not available".
 * - Reader mode and the lifecycle listener change on the UI thread only, in one method
 *   ({@link #reconcile()}) that makes them fit the session state of that moment.
 * - Android has one reader mode for each activity. When the Tangem SDK has the reader, this class does
 *   not switch reader mode off and does not touch the tag.
 */
public final class NFCTransportCore {
    public static final int DEFAULT_TIMEOUT_MS = 10000;
    public static final int MAX_TIMEOUT_MS = 600000;
    // the blocking call holds the JS thread: its time limit is short
    public static final int DEFAULT_SYNC_TIMEOUT_MS = 3000;
    public static final int MAX_SYNC_TIMEOUT_MS = 10000;
    // how often an open session looks at the Tangem state (UI thread)
    public static final long WATCH_MS = 500;
    // a blocking call with less time left than this does not start its exchange
    private static final int MIN_EXCHANGE_MS = 20;

    /** The ISO-DEP connection to a tag (android.nfc.tech.IsoDep). Every method can throw. */
    public interface IsoLink {
        boolean isConnected() throws Exception;

        void connect() throws Exception;

        void close() throws Exception;

        void setTimeout(int ms) throws Exception;

        int maxTransceiveLength() throws Exception;

        boolean extendedLengthSupported() throws Exception;

        byte[] transceive(byte[] apdu) throws Exception;
    }

    /** The answer to one call of JS. Exactly one of the two is called, one time. */
    public interface Reply {
        void resolve(Map<String, Object> value);

        void reject(NFCTransportFailure failure);
    }

    /** The Android parts. */
    public interface Host {
        NFCTransportOtherSession otherSession();

        /** Runs the work on the UI thread, after the work of earlier calls. Never in the calling method. */
        void runOnUi(Runnable work);

        void runOnUiLater(Runnable work, long delayMs);

        /** The activity is in front. */
        boolean isResumed();

        String lifecycleName();

        /** UI thread. */
        void enableReaderMode(int flags) throws Exception;

        /** UI thread. */
        void disableReaderMode() throws Exception;

        /** UI thread. */
        void setLifecycleListener(boolean on);

        void emit(String type, Map<String, Object> event);

        /** Milliseconds of a clock that only goes forward. */
        long now();
    }

    private final Host host;

    // state
    private final Object lock = new Object();
    // one exchange with the tag at a time
    private final ReentrantLock ioLock = new ReentrantLock();

    private int sessionCounter = 0;
    private int sessionId = 0;
    private boolean sessionActive = false;
    private int readerFlags = 0;
    private int timeoutMs = DEFAULT_TIMEOUT_MS;
    private int syncTimeoutMs = DEFAULT_SYNC_TIMEOUT_MS;
    @Nullable
    private Object tag;
    @Nullable
    private IsoLink iso;
    @Nullable
    private Map<String, Object> tagInfo;
    // the start that waits for reader mode
    private int pendingStartId = 0;
    @Nullable
    private Reply pendingStart;

    // UI thread only: the session that reader mode is on for (0: this class has no reader mode on)
    private int readerSession = 0;

    public NFCTransportCore(Host host) {
        this.host = host;
    }

    public ReentrantLock ioLock() {
        return ioLock;
    }

    /* Status ==================================================================== */

    /**
     * @param supported the device has NFC
     * @param enabled   NFC is switched on
     */
    public Map<String, Object> status(boolean supported, boolean enabled) {
        NFCTransportOtherSession other = host.otherSession();
        // the Tangem SDK took the reader: the session ends here too, so that JS that asks for the status
        // while it waits for a tag gets the sessionEnded event
        if (other.isTangem()) {
            end(NFCTransportSessionEnd.OTHER_SESSION, null);
        }

        // the references under the lock, the call into the NFC service outside it: an exchange can hold
        // the tag for a long time, and the UI thread needs the lock to end the session
        final IsoLink link;
        final Object current;
        synchronized (lock) {
            link = iso;
            current = tag;
        }
        boolean available = current != null;
        if (link != null) {
            Boolean connected = connected(link);
            if (connected == null) {
                // the tag is out of date: it is gone for this session
                dropTag(link);
                available = false;
            } else {
                available = connected;
            }
        }

        Map<String, Object> status = new LinkedHashMap<>();
        status.put("supported", supported);
        status.put("enabled", supported && enabled);
        synchronized (lock) {
            status.put("sessionActive", sessionActive);
            status.put("sessionId", sessionActive ? (Object) sessionId : null);
            status.put("tagConnected", tag != null);
            status.put("tagAvailable", tag != null && available);
            status.put("tag", tagInfo != null ? new LinkedHashMap<>(tagInfo) : null);
        }
        status.put("otherSession", other.state);
        status.put("otherSessionDetail", other.detail);
        status.put("lifecycle", host.lifecycleName());
        return status;
    }

    /** true / false, or null when the tag threw: it is out of date. */
    @Nullable
    private static Boolean connected(IsoLink link) {
        try {
            return link.isConnected();
        } catch (Throwable e) {
            return null;
        }
    }

    /* Session ==================================================================== */

    /**
     * @param blocker asked after "is there a session" and "does the Tangem SDK have the reader": a failure
     *                of the device (no NFC, NFC off, no activity), or null
     */
    public void start(int flags, int timeout, int syncTimeout, Callable<NFCTransportFailure> blocker, Reply reply) {
        synchronized (lock) {
            if (sessionActive) {
                reply.reject(NFCTransportFailure.of("SESSION_ACTIVE", "This module has a session", "start"));
                return;
            }
        }
        NFCTransportOtherSession other = host.otherSession();
        if (other.isTangem()) {
            reply.reject(NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "start")
                    .with("otherSessionDetail", other.detail));
            return;
        }
        NFCTransportFailure blocked;
        try {
            blocked = blocker.call();
        } catch (Throwable e) {
            blocked = NFCTransportFailure.of(e, "start");
        }
        if (blocked != null) {
            reply.reject(blocked);
            return;
        }

        final Reply replaced;
        synchronized (lock) {
            if (sessionActive) {
                reply.reject(NFCTransportFailure.of("SESSION_ACTIVE", "This module has a session", "start"));
                return;
            }
            // a start that still waits belongs to a session that was ended before it started
            replaced = pendingStart;
            sessionCounter += 1;
            sessionId = sessionCounter;
            sessionActive = true;
            readerFlags = flags;
            timeoutMs = Math.max(100, Math.min(MAX_TIMEOUT_MS, timeout));
            syncTimeoutMs = Math.max(100, Math.min(MAX_SYNC_TIMEOUT_MS, syncTimeout));
            tag = null;
            iso = null;
            tagInfo = null;
            pendingStartId = sessionId;
            pendingStart = reply;
        }
        if (replaced != null) {
            replaced.reject(NFCTransportFailure.of("NO_SESSION", "The session ended before it started", "start"));
        }
        host.runOnUi(this::reconcile);
    }

    /**
     * UI thread. Makes reader mode and the lifecycle listener fit the session state of this moment, and
     * answers the start that waits. Every start and every end posts one call; the calls run in order, so
     * a start and an end that come close together cannot leave reader mode or the listener in the state
     * of a session that is no more.
     */
    private void reconcile() {
        try {
            reconcileNow();
        } catch (Throwable e) {
            // nothing may stop the UI thread; a start that waits gets the failure, and its session is no more
            final Reply waiting;
            synchronized (lock) {
                waiting = pendingStart;
                if (waiting != null && sessionActive && sessionId == pendingStartId) {
                    sessionActive = false;
                }
                pendingStart = null;
                pendingStartId = 0;
            }
            if (waiting != null) {
                try {
                    host.disableReaderMode();
                } catch (Throwable ignored) {
                    // nothing was on
                }
                try {
                    waiting.reject(NFCTransportFailure.of(e, "start"));
                } catch (Throwable ignored) {
                    // the answer could not be given
                }
            }
        }
    }

    private void reconcileNow() {
        final int desired;
        final int flags;
        final int startId;
        final Reply start;
        synchronized (lock) {
            desired = sessionActive ? sessionId : 0;
            flags = readerFlags;
            startId = pendingStartId;
            start = pendingStart;
        }

        // 1. reader mode of a session that is no more
        if (readerSession != 0 && readerSession != desired) {
            host.setLifecycleListener(false);
            if (!host.otherSession().isTangem()) {
                try {
                    host.disableReaderMode();
                } catch (Throwable e) {
                    // the activity is gone: reader mode went with it
                }
            }
            readerSession = 0;
        }

        // 2. a start whose session ended before this ran: nothing is started
        if (start != null && startId != desired) {
            takePendingStart(startId);
            start.reject(NFCTransportFailure.of("NO_SESSION", "The session ended before it started", "start"));
        }

        // 3. reader mode for the session of now
        if (desired != 0 && readerSession != desired) {
            NFCTransportFailure failure = null;
            NFCTransportOtherSession other = host.otherSession();
            if (!host.isResumed()) {
                // reader mode works only while the activity is in front, and a pause that came before
                // this ran was not seen by this class
                failure = NFCTransportFailure.of("NO_ACTIVITY", "The app is not in front", "start")
                        .with("lifecycle", host.lifecycleName());
            } else if (other.isTangem()) {
                // asked again at the moment of the action
                failure = NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "start")
                        .with("otherSessionDetail", other.detail);
            } else {
                try {
                    // off, then on: a card that stayed on the phone is found again
                    try {
                        host.disableReaderMode();
                    } catch (Throwable e) {
                        // nothing was on
                    }
                    host.enableReaderMode(flags);
                } catch (Throwable e) {
                    failure = NFCTransportFailure.of(e, "start");
                }
            }

            if (failure == null) {
                try {
                    readerSession = desired;
                    // the session ends when the activity leaves the front
                    host.setLifecycleListener(true);
                    host.runOnUiLater(() -> watch(desired), WATCH_MS);
                } catch (Throwable e) {
                    failure = NFCTransportFailure.of(e, "start");
                    readerSession = 0;
                    try {
                        host.disableReaderMode();
                    } catch (Throwable ignored) {
                        // nothing was on
                    }
                }
            }

            Reply waiting = startId == desired ? takePendingStart(startId) : null;
            if (failure != null) {
                // no session, no event: the start tells its failure
                synchronized (lock) {
                    if (sessionActive && sessionId == desired) {
                        sessionActive = false;
                    }
                }
                if (waiting != null) {
                    waiting.reject(failure);
                }
                return;
            }
            if (waiting != null) {
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("sessionId", desired);
                waiting.resolve(result);
            }
        }
    }

    @Nullable
    private Reply takePendingStart(int id) {
        synchronized (lock) {
            if (pendingStart == null || pendingStartId != id) {
                return null;
            }
            Reply reply = pendingStart;
            pendingStart = null;
            pendingStartId = 0;
            return reply;
        }
    }

    /**
     * UI thread, while reader mode is on for a session of this class. The Tangem module switches its own
     * reader mode on over this one, and off at its stop, and tells nobody: without this look a session of
     * this class would stay "active" with no reader and no end.
     */
    private void watch(int id) {
        if (readerSession != id) {
            return;
        }
        try {
            if (host.otherSession().isTangem()) {
                end(NFCTransportSessionEnd.OTHER_SESSION, null);
                return;
            }
        } catch (Throwable e) {
            // nothing may stop the UI thread: look again later
        }
        host.runOnUiLater(() -> watch(id), WATCH_MS);
    }

    public void restartPolling(Reply reply) {
        final int polling;
        final int flags;
        synchronized (lock) {
            if (!sessionActive) {
                reply.reject(NFCTransportFailure.of("NO_SESSION", "No session", "restartPolling"));
                return;
            }
            polling = sessionId;
            flags = readerFlags;
        }
        if (preempted()) {
            reply.reject(NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "restartPolling"));
            return;
        }
        releaseTag(true);

        host.runOnUi(() -> {
            // the session ended, or the Tangem SDK took the reader, before this ran: leave reader mode as it is
            if (!isCurrent(polling) || readerSession != polling) {
                reply.reject(NFCTransportFailure.of("NO_SESSION", "No session", "restartPolling"));
                return;
            }
            if (preempted()) {
                reply.reject(NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "restartPolling"));
                return;
            }
            try {
                // a tag that is still in the field is found again
                host.disableReaderMode();
                host.enableReaderMode(flags);
                reply.resolve(new LinkedHashMap<>());
            } catch (Throwable e) {
                reply.reject(NFCTransportFailure.of(e, "restartPolling"));
            }
        });
    }

    /**
     * The one place where a session stops to exist, for every cause: endSession, the app to the
     * background, a reload, the Tangem SDK that took the reader.
     *
     * The sessionEnded event is sent before this returns, so that JS has it before the answer of
     * endSession.
     *
     * @param requested app, background or otherSession (NFCTransportSessionEnd)
     * @return false when there was no session
     */
    public boolean end(String requested, @Nullable NFCTransportFailure failure) {
        final int ended;
        final boolean started;
        synchronized (lock) {
            if (!sessionActive) {
                return false;
            }
            sessionActive = false;
            ended = sessionId;
            // its start still waits for the UI thread: JS knows no session yet
            started = !(pendingStart != null && pendingStartId == ended);
        }
        final NFCTransportSessionEnd how = NFCTransportSessionEnd.of(requested, host.otherSession());
        // the Tangem SDK has the card now: close() would reset its connection in the middle of a Tangem
        // command (Android 8 to 12 do not refuse a tag object of an earlier discovery)
        releaseTag(how.disableReaderMode);

        // a session that never started tells its end through the answer of its start (as on iOS)
        if (started) {
            Map<String, Object> event = new LinkedHashMap<>();
            event.put("sessionId", ended);
            event.put("cause", how.cause);
            event.put("error", failure != null ? failureMap(failure) : null);
            host.emit("sessionEnded", event);
        }

        host.runOnUi(this::reconcile);
        return true;
    }

    /**
     * The Tangem module started its reader mode on the same activity after this session started: the tags
     * go to the Tangem SDK from then on. This session ends; the reader and the tag are left to the SDK.
     */
    private boolean preempted() {
        if (!host.otherSession().isTangem()) {
            return false;
        }
        end(NFCTransportSessionEnd.OTHER_SESSION, null);
        return true;
    }

    private boolean isCurrent(int id) {
        synchronized (lock) {
            return sessionActive && sessionId == id;
        }
    }

    /* Tag ==================================================================== */

    /**
     * Forget the tag. With `close` the connection to it is closed: close() from this thread also stops an
     * exchange that waits on another thread (it ends with an exception there), so no ioLock here.
     */
    private void releaseTag(boolean close) {
        final IsoLink closing;
        synchronized (lock) {
            closing = iso;
            tag = null;
            iso = null;
            tagInfo = null;
        }
        if (close) {
            closeQuietly(closing);
        }
    }

    /** Forget this tag when it is still the tag of the session (it threw: it is out of date). */
    private void dropTag(IsoLink link) {
        synchronized (lock) {
            if (iso != link) {
                return;
            }
            tag = null;
            iso = null;
            tagInfo = null;
        }
    }

    private static void closeQuietly(@Nullable IsoLink link) {
        if (link == null) {
            return;
        }
        try {
            link.close();
        } catch (Throwable e) {
            // already closed, or out of date
        }
    }

    /**
     * A tag was found (binder thread).
     *
     * @param found    the tag object of the OS
     * @param link     its ISO-DEP connection, or null when the tag has none
     * @param describe the tag information; it asks the NFC service and can throw
     */
    public void tagDiscovered(Object found, @Nullable IsoLink link, Callable<Map<String, Object>> describe) {
        final int discovered;
        final int timeout;
        synchronized (lock) {
            if (!sessionActive) {
                return;
            }
            discovered = sessionId;
            timeout = timeoutMs;
        }
        // the tag of before was found by this session: it is this session's to close
        releaseTag(true);

        Map<String, Object> info;
        String stage = "connect";
        try {
            if (link != null) {
                ioLock.lock();
                try {
                    link.connect();
                    link.setTimeout(timeout);
                } finally {
                    ioLock.unlock();
                }
            }
            stage = "describe";
            info = describe.call();
        } catch (Throwable e) {
            closeQuietly(link);
            Map<String, Object> event = new LinkedHashMap<>();
            event.put("sessionId", discovered);
            event.put("error", failureMap(NFCTransportFailure.of(e, stage)));
            host.emit("tagConnectFailed", event);
            return;
        }

        synchronized (lock) {
            if (!sessionActive || sessionId != discovered) {
                closeQuietly(link);
                return;
            }
            tag = found;
            iso = link;
            tagInfo = info;
        }

        Map<String, Object> event = new LinkedHashMap<>();
        event.put("sessionId", discovered);
        event.put("tag", new LinkedHashMap<>(info));
        host.emit("tagFound", event);
    }

    /* APDU ==================================================================== */

    /**
     * @param blocking the call holds the JS thread: the short time limit, for the wait for another
     *                 exchange and the exchange together
     * @return the response (data + SW1 SW2) as upper case hex, or an NFCTransportFailure
     */
    public Object exchange(@Nullable String apduHex, boolean blocking) {
        byte[] apdu = NFCTransportApdu.fromHex(apduHex);
        if (apdu == null || NFCTransportApdu.parse(apdu) == null) {
            return NFCTransportFailure.of("INVALID_APDU", "Not an ISO 7816-4 command APDU", "transceive");
        }

        final IsoLink link;
        final int limit;
        synchronized (lock) {
            if (!sessionActive) {
                return NFCTransportFailure.of("NO_SESSION", "No session", "transceive");
            }
            if (tag == null) {
                return NFCTransportFailure.of("NO_TAG", "No connected tag", "transceive");
            }
            if (iso == null) {
                return NFCTransportFailure.of("TAG_NOT_SUPPORTED", "The tag has no ISO 7816 commands", "transceive");
            }
            link = iso;
            limit = blocking ? Math.min(timeoutMs, syncTimeoutMs) : timeoutMs;
        }
        // a look-up in a map and one field read: no cost that counts next to an exchange
        if (preempted()) {
            return NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "transceive");
        }

        final long entered = host.now();
        int budget = limit;
        if (blocking) {
            // another exchange (an NDEF call, an asynchronous transceive) can be going: the wait for it
            // and the exchange together get the limit
            boolean locked = false;
            try {
                locked = ioLock.tryLock(limit, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            int waited = (int) (host.now() - entered);
            budget = limit - waited;
            if (!locked || budget < MIN_EXCHANGE_MS) {
                if (locked) {
                    ioLock.unlock();
                }
                return NFCTransportFailure.of("SYNC_TIMEOUT", "Another exchange is going", "transceive")
                        .with("waitedMs", waited)
                        .with("timeoutMs", limit)
                        .with("blocking", true);
            }
        } else {
            ioLock.lock();
        }

        final int waitedMs = (int) (host.now() - entered);
        final long started = host.now();
        try {
            // the tag can be released, or another tag found, while this waited for the lock
            synchronized (lock) {
                if (!sessionActive) {
                    return NFCTransportFailure.of("NO_SESSION", "No session", "transceive");
                }
                if (iso != link) {
                    return NFCTransportFailure.of("NO_TAG", "No connected tag", "transceive");
                }
            }
            if (!link.isConnected()) {
                // after an NDEF call
                link.connect();
            }
            link.setTimeout(budget);
            int max = link.maxTransceiveLength();
            if (apdu.length > max) {
                return NFCTransportFailure.of("APDU_TOO_LONG", "The command is longer than this phone can send", "transceive")
                        .with("length", apdu.length)
                        .with("maxTransceiveLength", max)
                        .with("extendedLengthSupported", link.extendedLengthSupported());
            }
            byte[] response = link.transceive(apdu);
            if (response == null || response.length < 2) {
                return NFCTransportFailure.of(NFCTransportFailure.NATIVE_ERROR, "The tag gave no status word", "transceive")
                        .with("responseLength", response == null ? 0 : response.length);
            }
            return NFCTransportApdu.toHex(response);
        } catch (Throwable e) {
            // Android reports "no answer in time" and "the tag left the field" with the same exceptions:
            // the time the exchange took, next to its limit, lets JS tell them apart
            return NFCTransportFailure.of(e, "transceive")
                    .with("elapsedMs", (int) (host.now() - started))
                    .with("timeoutMs", budget)
                    .with("waitedMs", waitedMs)
                    .with("blocking", blocking);
        } finally {
            ioLock.unlock();
        }
    }

    /* NDEF (the Android calls are in the module; the state is here) ============================================ */

    /** The tag of the session for an NDEF call, or the failure. */
    public Object tagFor(String stage) {
        final Object current;
        synchronized (lock) {
            if (!sessionActive) {
                return NFCTransportFailure.of("NO_SESSION", "No session", stage);
            }
            if (tag == null) {
                return NFCTransportFailure.of("NO_TAG", "No connected tag", stage);
            }
            current = tag;
        }
        if (preempted()) {
            return NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", stage);
        }
        return current;
    }

    /** Android has one connection to a tag at a time: the ISO-DEP connection closes for an NDEF call. */
    public void closeIsoForNdef() {
        final IsoLink link;
        synchronized (lock) {
            link = iso;
        }
        if (link == null) {
            return;
        }
        Boolean connected = connected(link);
        if (connected == null || connected) {
            closeQuietly(link);
        }
    }

    /**
     * After an NDEF call: the ISO-DEP connection again, so that the tag is "available" as before (the card
     * has lost its selected application by the NDEF call in any case). A tag that is gone stays closed.
     */
    public void reconnectIsoAfterNdef() {
        final IsoLink link;
        final int timeout;
        synchronized (lock) {
            link = iso;
            timeout = timeoutMs;
        }
        if (link == null) {
            return;
        }
        try {
            if (!link.isConnected()) {
                link.connect();
                link.setTimeout(timeout);
            }
        } catch (Throwable e) {
            // the tag is gone: the next exchange and the status say so
        }
    }

    /* Results ==================================================================== */

    /** The form of an error inside an event or a synchronous result: the three keys of a promise rejection. */
    public static Map<String, Object> failureMap(NFCTransportFailure failure) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("code", failure.code);
        map.put("message", failure.message);
        map.put("userInfo", new LinkedHashMap<>(failure.facts));
        return map;
    }
}
