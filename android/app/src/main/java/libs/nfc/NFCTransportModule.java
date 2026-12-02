package libs.nfc;

import android.app.Activity;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import android.nfc.tech.NfcA;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.common.LifecycleState;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.lang.ref.WeakReference;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/**
 * NFC for JS: one reader mode session, command APDUs (ISO 7816-4, IsoDep) and NDEF.
 * See docs/nfc-transport.md.
 *
 * React Native makes this object when JS first asks for the module (NFCTransportPackage). It has no
 * constants and no initialize(): nothing runs before the first JS call. The lifecycle listener exists
 * only while a session is open.
 */
public class NFCTransportModule extends ReactContextBaseJavaModule
        implements NfcAdapter.ReaderCallback, LifecycleEventListener {
    static final String NAME = "NFCTransportModule";

    private static final String EVENT = "NFCTransportEvent";
    private static final int DEFAULT_TIMEOUT_MS = 10000;
    private static final int MAX_TIMEOUT_MS = 600000;
    // the blocking call holds the JS thread: its time limit is short
    private static final int DEFAULT_SYNC_TIMEOUT_MS = 3000;
    private static final int MAX_SYNC_TIMEOUT_MS = 10000;

    // state
    private final Object lock = new Object();
    // one exchange with the tag at a time
    private final ReentrantLock ioLock = new ReentrantLock();

    private int sessionCounter = 0;
    private int sessionId = 0;
    private boolean sessionActive = false;
    private WeakReference<Activity> sessionActivity = new WeakReference<>(null);
    private int readerFlags = 0;
    private int timeoutMs = DEFAULT_TIMEOUT_MS;
    private int syncTimeoutMs = DEFAULT_SYNC_TIMEOUT_MS;
    @Nullable
    private Tag tag;
    @Nullable
    private IsoDep isoDep;
    @Nullable
    private Map<String, Object> tagInfo;
    @Nullable
    private ExecutorService io;

    NFCTransportModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    @Override
    public void invalidate() {
        endSession(NFCTransportSessionEnd.APP, null);
        synchronized (lock) {
            if (io != null) {
                io.shutdown();
                io = null;
            }
        }
        super.invalidate();
    }

    // NativeEventEmitter asks for these two
    @ReactMethod
    public void addListener(String eventName) {
    }

    @ReactMethod
    public void removeListeners(double count) {
    }

    /* Status ==================================================================== */

    @ReactMethod
    public void getStatus(Promise promise) {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getReactApplicationContext());
        NFCTransportOtherSession other = otherSession();
        // the Tangem SDK took the reader: this is where JS, which asks for the status while it waits for a
        // tag, gets the sessionEnded event
        if (other.isTangem()) {
            endSession(NFCTransportSessionEnd.OTHER_SESSION, null);
        }

        WritableMap status = Arguments.createMap();
        status.putBoolean("supported", adapter != null);
        status.putBoolean("enabled", adapter != null && isEnabled(adapter));
        synchronized (lock) {
            status.putBoolean("sessionActive", sessionActive);
            if (sessionActive) {
                status.putInt("sessionId", sessionId);
            } else {
                status.putNull("sessionId");
            }
            status.putBoolean("tagConnected", tag != null);
            // false: the connection to the tag is closed (IsoDep). A tag that left the field is known after
            // the next exchange only.
            status.putBoolean("tagAvailable", tag != null && (isoDep == null || isoDep.isConnected()));
            if (tagInfo != null) {
                status.putMap("tag", toWritable(tagInfo));
            } else {
                status.putNull("tag");
            }
        }
        status.putString("otherSession", other.state);
        status.putString("otherSessionDetail", other.detail);
        status.putString("lifecycle", getReactApplicationContext().getLifecycleState().name());
        promise.resolve(status);
    }

    private static boolean isEnabled(NfcAdapter adapter) {
        try {
            return adapter.isEnabled();
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * The Tangem module of this React instance, read without a compile-time link to it.
     * The look-up is by module name: React Native's look-up by class needs a @ReactModule annotation,
     * which the Tangem module does not have.
     */
    private NFCTransportOtherSession otherSession() {
        try {
            Class.forName(NFCTransportOtherSession.TANGEM_MODULE_CLASS);
        } catch (Throwable e) {
            // this binary has no Tangem module
            return NFCTransportOtherSession.of(null);
        }
        try {
            ReactApplicationContext context = getReactApplicationContext();
            if (!context.hasActiveReactInstance()) {
                return NFCTransportOtherSession.unknown("noReactInstance");
            }
            NativeModule module =
                    context.getCatalystInstance().getNativeModule(NFCTransportOtherSession.TANGEM_MODULE_NAME);
            return NFCTransportOtherSession.of(module);
        } catch (Throwable e) {
            // an Error too: React Native's assertions throw AssertionError
            return NFCTransportOtherSession.unknown("moduleNotReadable: " + e.getClass().getName() + ": " + e.getMessage());
        }
    }

    /* Session ==================================================================== */

    @ReactMethod
    public void startSession(ReadableMap options, Promise promise) {
        synchronized (lock) {
            if (sessionActive) {
                reject(promise, NFCTransportFailure.of("SESSION_ACTIVE", "This module has a session", "start"));
                return;
            }
        }

        NFCTransportOtherSession other = otherSession();
        if (other.isTangem()) {
            reject(promise, NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "start")
                    .with("otherSessionDetail", other.detail));
            return;
        }

        final NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getReactApplicationContext());
        if (adapter == null) {
            reject(promise, NFCTransportFailure.of("NOT_SUPPORTED", "This device has no NFC", "start"));
            return;
        }
        if (!isEnabled(adapter)) {
            reject(promise, NFCTransportFailure.of("NOT_ENABLED", "NFC is switched off", "start"));
            return;
        }

        final Activity activity = getCurrentActivity();
        if (activity == null) {
            reject(promise, NFCTransportFailure.of("NO_ACTIVITY", "The app has no activity", "start"));
            return;
        }

        int flags = 0;
        if (options != null && options.hasKey("poll") && options.getType("poll") == ReadableType.Array) {
            ReadableArray poll = options.getArray("poll");
            for (int i = 0; poll != null && i < poll.size(); i++) {
                String name = poll.getType(i) == ReadableType.String ? poll.getString(i) : "";
                if ("iso14443".equals(name)) {
                    flags |= NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B;
                } else if ("iso15693".equals(name)) {
                    flags |= NfcAdapter.FLAG_READER_NFC_V;
                } else if ("iso18092".equals(name)) {
                    flags |= NfcAdapter.FLAG_READER_NFC_F;
                } else {
                    reject(promise, NFCTransportFailure.of("INVALID_OPTIONS", "poll is not valid", "start"));
                    return;
                }
            }
        }
        if (flags == 0) {
            flags = NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B;
        }
        // without `ndef` the OS must not send its NDEF commands to the tag before the app gets it
        if (!flag(options, "ndef")) {
            flags |= NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;
        }
        if (!flag(options, "platformSounds")) {
            flags |= NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS;
        }

        int timeout = DEFAULT_TIMEOUT_MS;
        if (options != null && options.hasKey("timeoutMs") && options.getType("timeoutMs") == ReadableType.Number) {
            timeout = Math.max(100, Math.min(MAX_TIMEOUT_MS, (int) options.getDouble("timeoutMs")));
        }
        int syncTimeout = DEFAULT_SYNC_TIMEOUT_MS;
        if (options != null && options.hasKey("syncTimeoutMs") && options.getType("syncTimeoutMs") == ReadableType.Number) {
            syncTimeout = Math.max(100, Math.min(MAX_SYNC_TIMEOUT_MS, (int) options.getDouble("syncTimeoutMs")));
        }

        final int started;
        synchronized (lock) {
            if (sessionActive) {
                reject(promise, NFCTransportFailure.of("SESSION_ACTIVE", "This module has a session", "start"));
                return;
            }
            sessionCounter += 1;
            sessionId = sessionCounter;
            started = sessionId;
            sessionActive = true;
            sessionActivity = new WeakReference<>(activity);
            readerFlags = flags;
            timeoutMs = timeout;
            syncTimeoutMs = syncTimeout;
            tag = null;
            isoDep = null;
            tagInfo = null;
            if (io == null) {
                io = Executors.newSingleThreadExecutor();
            }
        }

        final int readerModeFlags = flags;
        // Reader mode and the lifecycle listener are switched on and off on the UI thread only, so that a
        // start and an end that come close together are done in the order of the calls.
        UiThreadUtil.runOnUiThread(() -> {
            // endSession came before this ran: start nothing
            if (!isCurrentSession(started)) {
                reject(promise, NFCTransportFailure.of("NO_SESSION", "The session ended before it started", "start"));
                return;
            }
            // reader mode works only while the activity is in front, and a pause that came before this ran
            // was not seen by this module
            LifecycleState lifecycle = getReactApplicationContext().getLifecycleState();
            if (lifecycle != LifecycleState.RESUMED) {
                cancelStart(started);
                reject(promise, NFCTransportFailure.of("NO_ACTIVITY", "The app is not in front", "start")
                        .with("lifecycle", lifecycle.name()));
                return;
            }
            try {
                adapter.enableReaderMode(activity, this, readerModeFlags, null);
            } catch (Exception e) {
                cancelStart(started);
                reject(promise, NFCTransportFailure.of(e, "start"));
                return;
            }
            // the session ends when the activity leaves the front
            getReactApplicationContext().addLifecycleEventListener(this);

            WritableMap result = Arguments.createMap();
            result.putInt("sessionId", started);
            promise.resolve(result);
        });
    }

    private boolean isCurrentSession(int id) {
        synchronized (lock) {
            return sessionActive && sessionId == id;
        }
    }

    /** A start that did not get as far as reader mode: no session, no event. */
    private void cancelStart(int id) {
        synchronized (lock) {
            if (sessionActive && sessionId == id) {
                sessionActive = false;
                sessionActivity = new WeakReference<>(null);
            }
        }
    }

    private static boolean flag(@Nullable ReadableMap options, String key) {
        return options != null && options.hasKey(key) && options.getType(key) == ReadableType.Boolean
                && options.getBoolean(key);
    }

    @ReactMethod
    public void setMessage(String text, Promise promise) {
        // Android has no system sheet
        promise.resolve(false);
    }

    @ReactMethod
    public void restartPolling(Promise promise) {
        final Activity activity;
        final int flags;
        final int polling;
        synchronized (lock) {
            if (!sessionActive) {
                reject(promise, NFCTransportFailure.of("NO_SESSION", "No session", "restartPolling"));
                return;
            }
            activity = sessionActivity.get();
            flags = readerFlags;
            polling = sessionId;
        }
        if (preempted()) {
            reject(promise, NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "restartPolling"));
            return;
        }
        releaseTag();

        final NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getReactApplicationContext());
        if (adapter == null || activity == null) {
            endSession(NFCTransportSessionEnd.BACKGROUND, null);
            reject(promise, NFCTransportFailure.of("NO_SESSION", "No session", "restartPolling"));
            return;
        }
        UiThreadUtil.runOnUiThread(() -> {
            // the session ended, or the Tangem SDK took the reader, before this ran: leave reader mode as it is
            if (!isCurrentSession(polling)) {
                reject(promise, NFCTransportFailure.of("NO_SESSION", "No session", "restartPolling"));
                return;
            }
            if (preempted()) {
                reject(promise, NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "restartPolling"));
                return;
            }
            try {
                // a tag that is still in the field is found again
                adapter.disableReaderMode(activity);
                adapter.enableReaderMode(activity, this, flags, null);
                promise.resolve(Arguments.createMap());
            } catch (Exception e) {
                reject(promise, NFCTransportFailure.of(e, "restartPolling"));
            }
        });
    }

    @ReactMethod
    public void endSession(ReadableMap options, Promise promise) {
        WritableMap result = Arguments.createMap();
        result.putBoolean("ended", endSession(NFCTransportSessionEnd.APP, null));
        promise.resolve(result);
    }

    /**
     * The one place where a session stops to exist for this module, for every cause.
     *
     * Reader mode is switched off only when the Tangem SDK does not have the reader (NFCTransportSessionEnd):
     * Android has one reader mode for each activity, and the Tangem prompt would not find its card.
     *
     * @param requested app (endSession, reload), background (the activity left the front) or otherSession
     * @return false when there was no session
     */
    private boolean endSession(String requested, @Nullable NFCTransportFailure failure) {
        final int ended;
        final Activity activity;
        synchronized (lock) {
            if (!sessionActive) {
                return false;
            }
            sessionActive = false;
            ended = sessionId;
            activity = sessionActivity.get();
            sessionActivity = new WeakReference<>(null);
        }
        releaseTag();

        final NFCTransportSessionEnd end = NFCTransportSessionEnd.of(requested, otherSession());
        // on the UI thread, as the start: after a start that is still waiting there
        UiThreadUtil.runOnUiThread(() -> {
            // a new session of this module can be there by now: its listener and its reader mode stay
            if (isAnySessionActive()) {
                return;
            }
            getReactApplicationContext().removeLifecycleEventListener(this);
            // asked again at the moment of the action
            if (end.disableReaderMode && activity != null
                    && NFCTransportSessionEnd.of(requested, otherSession()).disableReaderMode) {
                try {
                    NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getReactApplicationContext());
                    if (adapter != null) {
                        adapter.disableReaderMode(activity);
                    }
                } catch (Exception e) {
                    // the activity is gone: reader mode went with it
                }
            }
        });

        WritableMap event = Arguments.createMap();
        event.putInt("sessionId", ended);
        event.putString("cause", end.cause);
        if (failure != null) {
            event.putMap("error", toWritable(failure));
        } else {
            event.putNull("error");
        }
        emit("sessionEnded", event);
        return true;
    }

    private boolean isAnySessionActive() {
        synchronized (lock) {
            return sessionActive;
        }
    }

    /**
     * The Tangem module started its reader mode on the same activity after this session started:
     * the tags go to the Tangem SDK from then on. This session ends; the reader is left to the SDK.
     */
    private boolean preempted() {
        NFCTransportOtherSession other = otherSession();
        if (!other.isTangem()) {
            return false;
        }
        endSession(NFCTransportSessionEnd.OTHER_SESSION, null);
        return true;
    }

    /**
     * Forget the tag and close the connection to it. close() from this thread also stops an exchange
     * that waits on another thread (it ends with an IOException there): no ioLock here.
     */
    private void releaseTag() {
        final IsoDep closing;
        synchronized (lock) {
            closing = isoDep;
            tag = null;
            isoDep = null;
            tagInfo = null;
        }
        if (closing != null) {
            try {
                closing.close();
            } catch (Exception e) {
                // already closed
            }
        }
    }

    /* LifecycleEventListener (only while a session is open) ==================================================== */

    @Override
    public void onHostResume() {
    }

    @Override
    public void onHostPause() {
        endSession(NFCTransportSessionEnd.BACKGROUND, null);
    }

    @Override
    public void onHostDestroy() {
        endSession(NFCTransportSessionEnd.BACKGROUND, null);
    }

    /* NfcAdapter.ReaderCallback (binder thread) ==================================================== */

    @Override
    public void onTagDiscovered(Tag found) {
        final int discovered;
        final int timeout;
        synchronized (lock) {
            if (!sessionActive) {
                return;
            }
            discovered = sessionId;
            timeout = timeoutMs;
        }
        releaseTag();

        IsoDep iso = IsoDep.get(found);
        if (iso != null) {
            try {
                ioLock.lock();
                try {
                    iso.connect();
                    iso.setTimeout(timeout);
                } finally {
                    ioLock.unlock();
                }
            } catch (Exception e) {
                WritableMap event = Arguments.createMap();
                event.putInt("sessionId", discovered);
                event.putMap("error", toWritable(NFCTransportFailure.of(e, "connect")));
                emit("tagConnectFailed", event);
                return;
            }
        }

        Map<String, Object> info = describe(found, iso);
        synchronized (lock) {
            if (!sessionActive || sessionId != discovered) {
                if (iso != null) {
                    try {
                        iso.close();
                    } catch (Exception e) {
                        // already closed
                    }
                }
                return;
            }
            tag = found;
            isoDep = iso;
            tagInfo = info;
        }

        WritableMap event = Arguments.createMap();
        event.putInt("sessionId", discovered);
        event.putMap("tag", toWritable(info));
        emit("tagFound", event);
    }

    private static Map<String, Object> describe(Tag found, @Nullable IsoDep iso) {
        Map<String, Object> info = new LinkedHashMap<>();
        boolean ndef = false;
        StringBuilder techs = new StringBuilder();
        for (String tech : found.getTechList()) {
            String name = tech.substring(tech.lastIndexOf('.') + 1);
            if (techs.length() > 0) {
                techs.append(',');
            }
            techs.append(name);
            if ("Ndef".equals(name) || "NdefFormatable".equals(name)) {
                ndef = true;
            }
        }

        String type = "unknown";
        if (iso != null) {
            type = "iso7816";
        } else if (ndef) {
            type = "ndef";
        }
        info.put("type", type);
        info.put("uid", NFCTransportApdu.toHex(found.getId()));
        // Type A: historical bytes of the ATS. Type B: higher layer response of the ATTRIB answer.
        info.put("historicalBytes", iso != null ? NFCTransportApdu.toHex(iso.getHistoricalBytes()) : null);
        info.put("applicationData", iso != null ? NFCTransportApdu.toHex(iso.getHiLayerResponse()) : null);
        info.put("selectedAid", null);
        info.put("techs", techs.toString());

        NfcA nfcA = NfcA.get(found);
        if (nfcA != null) {
            info.put("atqa", NFCTransportApdu.toHex(nfcA.getAtqa()));
            info.put("sak", (int) nfcA.getSak());
        }
        if (iso != null) {
            info.put("maxTransceiveLength", iso.getMaxTransceiveLength());
            info.put("extendedLengthSupported", iso.isExtendedLengthApduSupported());
        }
        return info;
    }

    /* APDU ==================================================================== */

    @ReactMethod
    public void transceive(final String apdu, final Promise promise) {
        final Runnable work = () -> {
            Object result = exchange(apdu, false);
            if (result instanceof NFCTransportFailure) {
                reject(promise, (NFCTransportFailure) result);
            } else {
                WritableMap map = Arguments.createMap();
                map.putString("response", (String) result);
                promise.resolve(map);
            }
        };

        final ExecutorService executor;
        synchronized (lock) {
            executor = io;
        }
        if (executor == null) {
            // no session was ever started: exchange() gives the failure, nothing goes to a tag
            work.run();
            return;
        }
        try {
            executor.execute(work);
        } catch (Exception e) {
            reject(promise, NFCTransportFailure.of(e, "transceive"));
        }
    }

    /**
     * Blocking form of transceive: runs on the JS thread, which waits for the tag.
     * For protocol code written for a synchronous transport. Its time limit is syncTimeoutMs (10 seconds
     * at most), for the wait for another exchange and for the exchange itself.
     */
    @ReactMethod(isBlockingSynchronousMethod = true)
    public WritableMap transceiveSync(String apdu) {
        Object result = exchange(apdu, true);
        WritableMap map = Arguments.createMap();
        if (result instanceof NFCTransportFailure) {
            map.putMap("error", toWritable((NFCTransportFailure) result));
        } else {
            map.putString("response", (String) result);
        }
        return map;
    }

    /**
     * @param blocking the call holds the JS thread: the short time limit
     * @return the response (data + SW1 SW2) as upper case hex, or an NFCTransportFailure
     */
    private Object exchange(@Nullable String apduHex, boolean blocking) {
        byte[] apdu = NFCTransportApdu.fromHex(apduHex);
        if (apdu == null || NFCTransportApdu.parse(apdu) == null) {
            return NFCTransportFailure.of("INVALID_APDU", "Not an ISO 7816-4 command APDU", "transceive");
        }

        final IsoDep iso;
        final int limit;
        synchronized (lock) {
            if (!sessionActive) {
                return NFCTransportFailure.of("NO_SESSION", "No session", "transceive");
            }
            if (tag == null) {
                return NFCTransportFailure.of("NO_TAG", "No connected tag", "transceive");
            }
            if (isoDep == null) {
                return NFCTransportFailure.of("TAG_NOT_SUPPORTED", "The tag has no ISO 7816 commands", "transceive");
            }
            iso = isoDep;
            limit = blocking ? Math.min(timeoutMs, syncTimeoutMs) : timeoutMs;
        }
        // a look-up in a map and one field read: no cost that counts next to an exchange
        if (preempted()) {
            return NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", "transceive");
        }

        final long started = SystemClock.elapsedRealtime();
        if (blocking) {
            // another exchange (an NDEF call, an asynchronous transceive) can be going: do not wait for it
            // longer than the limit
            boolean locked = false;
            try {
                locked = ioLock.tryLock(limit, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            if (!locked) {
                return NFCTransportFailure.of("SYNC_TIMEOUT", "Another exchange is going", "transceive")
                        .with("elapsedMs", (int) (SystemClock.elapsedRealtime() - started))
                        .with("timeoutMs", limit);
            }
        } else {
            ioLock.lock();
        }
        try {
            if (!iso.isConnected()) {
                // after an NDEF call
                iso.connect();
            }
            iso.setTimeout(limit);
            int max = iso.getMaxTransceiveLength();
            if (apdu.length > max) {
                return NFCTransportFailure.of("APDU_TOO_LONG", "The command is longer than this phone can send", "transceive")
                        .with("length", apdu.length)
                        .with("maxTransceiveLength", max)
                        .with("extendedLengthSupported", iso.isExtendedLengthApduSupported());
            }
            byte[] response = iso.transceive(apdu);
            if (response == null || response.length < 2) {
                return NFCTransportFailure.of(NFCTransportFailure.NATIVE_ERROR, "The tag gave no status word", "transceive")
                        .with("responseLength", response == null ? 0 : response.length);
            }
            return NFCTransportApdu.toHex(response);
        } catch (Exception e) {
            // Android reports "no answer in time" and "the tag left the field" with the same exceptions:
            // the time the exchange took, next to its limit, lets JS tell them apart
            return NFCTransportFailure.of(e, "transceive")
                    .with("elapsedMs", (int) (SystemClock.elapsedRealtime() - started))
                    .with("timeoutMs", limit)
                    .with("blocking", blocking);
        } finally {
            ioLock.unlock();
        }
    }

    /* NDEF ==================================================================== */

    @Nullable
    private Tag tagForNdef(Promise promise, String stage) {
        final Tag current;
        synchronized (lock) {
            if (!sessionActive) {
                reject(promise, NFCTransportFailure.of("NO_SESSION", "No session", stage));
                return null;
            }
            if (tag == null) {
                reject(promise, NFCTransportFailure.of("NO_TAG", "No connected tag", stage));
                return null;
            }
            current = tag;
        }
        if (preempted()) {
            reject(promise, NFCTransportFailure.of("OTHER_SESSION_ACTIVE", "The Tangem SDK has the NFC reader", stage));
            return null;
        }
        return current;
    }

    /** Android has one connection to a tag at a time: the IsoDep connection closes for an NDEF call. */
    private void closeIsoDepForNdef() {
        final IsoDep iso;
        synchronized (lock) {
            iso = isoDep;
        }
        if (iso != null && iso.isConnected()) {
            try {
                iso.close();
            } catch (Exception e) {
                // already closed
            }
        }
    }

    private void runIo(Promise promise, String stage, Runnable work) {
        final ExecutorService executor;
        synchronized (lock) {
            executor = io;
        }
        if (executor == null) {
            reject(promise, NFCTransportFailure.of("NO_SESSION", "No session", stage));
            return;
        }
        try {
            executor.execute(work);
        } catch (Exception e) {
            reject(promise, NFCTransportFailure.of(e, stage));
        }
    }

    @ReactMethod
    public void ndefRead(final Promise promise) {
        runIo(promise, "ndefRead", () -> {
            Tag current = tagForNdef(promise, "ndefRead");
            if (current == null) {
                return;
            }
            ioLock.lock();
            try {
                closeIsoDepForNdef();

                WritableMap result = Arguments.createMap();
                Ndef ndef = Ndef.get(current);
                if (ndef == null) {
                    // a tag that can be formatted has NDEF and no message; any other tag has no NDEF
                    boolean formatable = NdefFormatable.get(current) != null;
                    result.putString("status", formatable ? "readWrite" : "notSupported");
                    result.putBoolean("formatable", formatable);
                    result.putInt("capacity", 0);
                    result.putArray("records", Arguments.createArray());
                    promise.resolve(result);
                    return;
                }

                try {
                    ndef.connect();
                    NdefMessage message = ndef.getNdefMessage();
                    WritableArray records = Arguments.createArray();
                    if (message != null) {
                        for (NdefRecord record : message.getRecords()) {
                            WritableMap item = Arguments.createMap();
                            item.putInt("tnf", record.getTnf());
                            item.putString("type", NFCTransportApdu.toHex(record.getType()));
                            item.putString("id", NFCTransportApdu.toHex(record.getId()));
                            item.putString("payload", NFCTransportApdu.toHex(record.getPayload()));
                            records.pushMap(item);
                        }
                    }
                    result.putString("status", ndef.isWritable() ? "readWrite" : "readOnly");
                    result.putInt("capacity", ndef.getMaxSize());
                    result.putString("ndefType", ndef.getType());
                    result.putArray("records", records);
                    promise.resolve(result);
                } catch (Exception e) {
                    reject(promise, NFCTransportFailure.of(e, "ndefRead"));
                } finally {
                    try {
                        ndef.close();
                    } catch (Exception e) {
                        // already closed
                    }
                }
            } finally {
                ioLock.unlock();
            }
        });
    }

    @ReactMethod
    public void ndefWrite(final ReadableArray records, final Promise promise) {
        final NdefMessage message;
        try {
            message = toMessage(records);
        } catch (Exception e) {
            reject(promise, NFCTransportFailure.of("INVALID_NDEF", "The NDEF records are not valid", "ndefWrite")
                    .with("exception", e.getClass().getName())
                    .with("message", e.getMessage() != null ? e.getMessage() : ""));
            return;
        }

        runIo(promise, "ndefWrite", () -> {
            Tag current = tagForNdef(promise, "ndefWrite");
            if (current == null) {
                return;
            }
            ioLock.lock();
            try {
                closeIsoDepForNdef();

                Ndef ndef = Ndef.get(current);
                if (ndef != null) {
                    try {
                        ndef.connect();
                        if (!ndef.isWritable()) {
                            reject(promise, NFCTransportFailure.of("NDEF_READ_ONLY", "The tag cannot be written", "ndefWrite"));
                            return;
                        }
                        int size = message.getByteArrayLength();
                        if (size > ndef.getMaxSize()) {
                            reject(promise, NFCTransportFailure.of("NDEF_TOO_LARGE", "The message does not fit on the tag", "ndefWrite")
                                    .with("length", size)
                                    .with("capacity", ndef.getMaxSize()));
                            return;
                        }
                        ndef.writeNdefMessage(message);
                        promise.resolve(Arguments.createMap());
                    } catch (Exception e) {
                        reject(promise, NFCTransportFailure.of(e, "ndefWrite"));
                    } finally {
                        try {
                            ndef.close();
                        } catch (Exception e) {
                            // already closed
                        }
                    }
                    return;
                }

                NdefFormatable formatable = NdefFormatable.get(current);
                if (formatable == null) {
                    reject(promise, NFCTransportFailure.of("TAG_NOT_SUPPORTED", "The tag has no NDEF", "ndefWrite"));
                    return;
                }
                try {
                    formatable.connect();
                    formatable.format(message);
                    promise.resolve(Arguments.createMap());
                } catch (Exception e) {
                    reject(promise, NFCTransportFailure.of(e, "ndefWrite"));
                } finally {
                    try {
                        formatable.close();
                    } catch (Exception e) {
                        // already closed
                    }
                }
            } finally {
                ioLock.unlock();
            }
        });
    }

    private static NdefMessage toMessage(@Nullable ReadableArray records) {
        if (records == null || records.size() == 0) {
            throw new IllegalArgumentException("no records");
        }
        NdefRecord[] out = new NdefRecord[records.size()];
        for (int i = 0; i < out.length; i++) {
            if (records.getType(i) != ReadableType.Map) {
                throw new IllegalArgumentException("record " + i);
            }
            ReadableMap record = records.getMap(i);
            if (!record.hasKey("tnf") || record.getType("tnf") != ReadableType.Number) {
                throw new IllegalArgumentException("record " + i);
            }
            double tnf = record.getDouble("tnf");
            byte[] type = hexValue(record, "type");
            byte[] id = hexValue(record, "id");
            byte[] payload = hexValue(record, "payload");
            if (tnf != Math.rint(tnf) || type == null || id == null || payload == null
                    || !NFCTransportApdu.isNdefRecord((int) tnf, type.length, id.length, payload.length)) {
                throw new IllegalArgumentException("record " + i);
            }
            out[i] = new NdefRecord((short) tnf, type, id, payload);
        }
        return new NdefMessage(out);
    }

    /** No key or null: empty. Text: its bytes, null when it is not hex. Any other value: null. */
    @Nullable
    private static byte[] hexValue(ReadableMap record, String key) {
        if (!record.hasKey(key) || record.isNull(key)) {
            return new byte[0];
        }
        if (record.getType(key) != ReadableType.String) {
            return null;
        }
        return NFCTransportApdu.fromHex(record.getString(key));
    }

    /* Results ==================================================================== */

    private static WritableMap toWritable(Map<String, Object> values) {
        WritableMap map = Arguments.createMap();
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            Object value = entry.getValue();
            if (value instanceof String) {
                map.putString(entry.getKey(), (String) value);
            } else if (value instanceof Integer) {
                map.putInt(entry.getKey(), (Integer) value);
            } else if (value instanceof Boolean) {
                map.putBoolean(entry.getKey(), (Boolean) value);
            } else {
                map.putNull(entry.getKey());
            }
        }
        return map;
    }

    /** The form of an error inside an event or a synchronous result: the three keys of a promise rejection. */
    private static WritableMap toWritable(NFCTransportFailure failure) {
        WritableMap map = Arguments.createMap();
        map.putString("code", failure.code);
        map.putString("message", failure.message);
        map.putMap("userInfo", toWritable(failure.facts));
        return map;
    }

    private static void reject(Promise promise, NFCTransportFailure failure) {
        promise.reject(failure.code, failure.message, toWritable(failure.facts));
    }

    private void emit(String type, WritableMap event) {
        ReactApplicationContext context = getReactApplicationContext();
        if (!context.hasActiveReactInstance()) {
            return;
        }
        event.putString("type", type);
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(EVENT, event);
    }
}
