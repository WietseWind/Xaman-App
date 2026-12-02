package libs.screenfacts;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ComponentCallbacks;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.Configuration;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.Display;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.Window;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Dynamic;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.module.annotations.ReactModule;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import com.xrpllabs.xumm.AndroidWindowLayout;

import java.lang.ref.WeakReference;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * Raw facts about the screen, the window and the device for JS: a snapshot, one change event and a
 * read-by-name function for public properties. See docs/screen-facts.md.
 *
 * React Native makes this module on the first JS call (ScreenFactsPackage). It has no constants and no
 * initialize(). It listens to the system only while JS has a listener.
 */
@ReactModule(name = ScreenFactsModule.NAME)
public class ScreenFactsModule extends ReactContextBaseJavaModule implements LifecycleEventListener {
    public static final String NAME = "ScreenFactsModule";
    static final String EVENT = "ScreenFactsChanged";

    /** The roots of the read-by-name function. */
    static final List<String> ROOTS = Arrays.asList(
            "display", "displayMode", "windowMetrics", "maximumWindowMetrics", "configuration", "insets",
            "displayCutout", "displayMetrics", "window", "decorView", "powerManager", "build", "buildVersion");

    // A second look after a change: some values settle after the call that told the change.
    private static final long SETTLE_DELAY_MS = 400;
    // The least time between two change events: a window that the user drags changes its size at each frame.
    private static final long MIN_EVENT_INTERVAL_MS = 100;
    private static final long SYNC_WAIT_MS = 1000;

    // Process wide: the sequence number goes up each time a snapshot differs from the one before it. It
    // outlives a reload of the JS side.
    private static Map<String, Object> lastBuilt;
    private static long sequence;

    private final ReactApplicationContext reactContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    // UI thread only
    private int listenerCount;
    private boolean observing;
    private boolean checkPending;
    private boolean settlePending;
    private boolean invalidated;
    private long lastSentAt;
    private Map<String, Object> lastSent;
    private Float hingeAngle;
    private WeakReference<View> observedDecor;

    private final ViewTreeObserver.OnGlobalLayoutListener layoutListener = this::scheduleCheck;
    private final View.OnLayoutChangeListener layoutChangeListener =
            (view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> scheduleCheck();
    private final AndroidWindowLayout.WindowStateListener windowStateListener = state -> postCheck();
    private final ComponentCallbacks componentCallbacks = new ComponentCallbacks() {
        @Override
        public void onConfigurationChanged(@NonNull Configuration configuration) {
            postCheck();
        }

        @Override
        public void onLowMemory() {
            // not a screen fact
        }
    };
    private final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        @Override
        public void onDisplayAdded(int displayId) {
            postCheck();
        }

        @Override
        public void onDisplayRemoved(int displayId) {
            postCheck();
        }

        @Override
        public void onDisplayChanged(int displayId) {
            postCheck();
        }
    };
    private final SensorEventListener hingeListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            if (event != null && event.values != null && event.values.length > 0) {
                float angle = event.values[0];
                mainHandler.post(() -> {
                    hingeAngle = angle;
                    scheduleCheck();
                });
            }
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {
            // not used
        }
    };
    private final BroadcastReceiver powerReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            postCheck();
        }
    };
    private Object thermalListener;

    public ScreenFactsModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    @Override
    public void invalidate() {
        UiThreadUtil.runOnUiThread(() -> {
            invalidated = true;
            listenerCount = 0;
            detach();
        });
        super.invalidate();
    }

    // ---- observers ----

    private void postCheck() {
        mainHandler.post(this::scheduleCheck);
    }

    private void attach() {
        if (observing || invalidated) {
            return;
        }
        observing = true;
        reactContext.addLifecycleEventListener(this);
        reactContext.registerComponentCallbacks(componentCallbacks);
        AndroidWindowLayout.addWindowStateListener(windowStateListener);
        DisplayManager displays = (DisplayManager) reactContext.getSystemService(Context.DISPLAY_SERVICE);
        if (displays != null) {
            displays.registerDisplayListener(displayListener, mainHandler);
        }
        SensorManager sensors = (SensorManager) reactContext.getSystemService(Context.SENSOR_SERVICE);
        if (sensors != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Sensor hinge = sensors.getDefaultSensor(Sensor.TYPE_HINGE_ANGLE);
            if (hinge != null) {
                sensors.registerListener(hingeListener, hinge, SensorManager.SENSOR_DELAY_NORMAL);
            }
        }
        try {
            ContextCompat.registerReceiver(reactContext, powerReceiver,
                    new IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (RuntimeException ignored) {
            // the power save state is then only read with the other changes
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            PowerManager power = (PowerManager) reactContext.getSystemService(Context.POWER_SERVICE);
            if (power != null) {
                PowerManager.OnThermalStatusChangedListener listener = status -> postCheck();
                thermalListener = listener;
                power.addThermalStatusListener(listener);
            }
        }
        observeDecor();
    }

    private void detach() {
        if (!observing) {
            return;
        }
        observing = false;
        reactContext.removeLifecycleEventListener(this);
        reactContext.unregisterComponentCallbacks(componentCallbacks);
        AndroidWindowLayout.removeWindowStateListener(windowStateListener);
        DisplayManager displays = (DisplayManager) reactContext.getSystemService(Context.DISPLAY_SERVICE);
        if (displays != null) {
            displays.unregisterDisplayListener(displayListener);
        }
        SensorManager sensors = (SensorManager) reactContext.getSystemService(Context.SENSOR_SERVICE);
        if (sensors != null) {
            sensors.unregisterListener(hingeListener);
        }
        try {
            reactContext.unregisterReceiver(powerReceiver);
        } catch (RuntimeException ignored) {
            // it was not registered
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && thermalListener != null) {
            PowerManager power = (PowerManager) reactContext.getSystemService(Context.POWER_SERVICE);
            if (power != null) {
                power.removeThermalStatusListener((PowerManager.OnThermalStatusChangedListener) thermalListener);
            }
            thermalListener = null;
        }
        unobserveDecor();
    }

    /** Listens to the layout of the window of the current activity. Adds nothing to the window. */
    private void observeDecor() {
        Activity activity = getCurrentActivity();
        Window window = activity == null ? null : activity.getWindow();
        View decor = window == null ? null : window.peekDecorView();
        View observed = observedDecor == null ? null : observedDecor.get();
        if (decor == observed) {
            return;
        }
        unobserveDecor();
        if (decor == null) {
            return;
        }
        decor.getViewTreeObserver().addOnGlobalLayoutListener(layoutListener);
        decor.addOnLayoutChangeListener(layoutChangeListener);
        observedDecor = new WeakReference<>(decor);
    }

    private void unobserveDecor() {
        View observed = observedDecor == null ? null : observedDecor.get();
        observedDecor = null;
        if (observed != null) {
            ViewTreeObserver observer = observed.getViewTreeObserver();
            if (observer.isAlive()) {
                observer.removeOnGlobalLayoutListener(layoutListener);
            }
            observed.removeOnLayoutChangeListener(layoutChangeListener);
        }
    }

    @Override
    public void onHostResume() {
        if (observing) {
            // the app can have another activity now
            observeDecor();
            scheduleCheck();
        }
    }

    @Override
    public void onHostPause() {
        // nothing
    }

    @Override
    public void onHostDestroy() {
        if (observing) {
            unobserveDecor();
        }
    }

    // ---- snapshot, change event ----

    private Map<String, Object> buildSnapshot() {
        Map<String, Object> snapshot = ScreenFactsSnapshot.build(reactContext, getCurrentActivity(), hingeAngle);
        Map<String, Object> comparable = ScreenFactsReader.comparable(snapshot);
        synchronized (ScreenFactsModule.class) {
            if (lastBuilt == null || !lastBuilt.equals(comparable)) {
                lastBuilt = comparable;
                sequence += 1;
            }
            snapshot.put("seq", (double) sequence);
        }
        return snapshot;
    }

    /**
     * Many signals come for one change. They are taken together: one look at the next turn of the UI
     * thread, and one more after the values have settled. Two events are at least MIN_EVENT_INTERVAL_MS
     * apart. UI thread.
     */
    private void scheduleCheck() {
        if (listenerCount <= 0 || checkPending || invalidated) {
            return;
        }
        checkPending = true;
        // an event went out a moment ago: the next look is when the interval is over (it sees the values of then)
        long wait = MIN_EVENT_INTERVAL_MS - (SystemClock.uptimeMillis() - lastSentAt);
        mainHandler.postDelayed(() -> check(true), Math.max(0, wait));
    }

    private void check(boolean settleAfter) {
        checkPending = false;
        if (listenerCount <= 0 || invalidated || !reactContext.hasActiveReactInstance()) {
            return;
        }
        if (observing) {
            observeDecor();
        }
        Map<String, Object> snapshot;
        try {
            snapshot = buildSnapshot();
        } catch (RuntimeException error) {
            return;
        }
        Map<String, Object> comparable = ScreenFactsReader.comparable(snapshot);
        if (lastSent == null || !lastSent.equals(comparable)) {
            lastSent = comparable;
            lastSentAt = SystemClock.uptimeMillis();
            reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit(EVENT, Arguments.makeNativeMap(snapshot));
        }
        if (settleAfter && !settlePending) {
            settlePending = true;
            mainHandler.postDelayed(() -> {
                settlePending = false;
                check(false);
            }, SETTLE_DELAY_MS);
        }
    }

    // ---- JS API ----

    @ReactMethod
    public void addListener(String eventName) {
        UiThreadUtil.runOnUiThread(() -> {
            if (invalidated) {
                return;
            }
            listenerCount += 1;
            attach();
            // the first listener gets the snapshot of now (also after a reload of the JS side)
            scheduleCheck();
        });
    }

    @ReactMethod
    public void removeListeners(double count) {
        UiThreadUtil.runOnUiThread(() -> {
            listenerCount = Math.max(0, listenerCount - (int) count);
            if (listenerCount == 0) {
                detach();
            }
        });
    }

    @ReactMethod
    public void getSnapshot(Promise promise) {
        UiThreadUtil.runOnUiThread(() -> {
            try {
                promise.resolve(Arguments.makeNativeMap(buildSnapshot()));
            } catch (RuntimeException error) {
                promise.reject("SNAPSHOT_FAILED", error.getClass().getSimpleName());
            }
        });
    }

    /**
     * The snapshot as the answer of the call itself: for code that runs while the JS bundle loads. The JS
     * thread waits for the UI thread here, one second at most; null when there is no answer in that time.
     */
    @ReactMethod(isBlockingSynchronousMethod = true)
    public WritableMap getSnapshotSync() {
        try {
            if (UiThreadUtil.isOnUiThread()) {
                return Arguments.makeNativeMap(buildSnapshot());
            }
            FutureTask<Map<String, Object>> task = new FutureTask<>(this::buildSnapshot);
            mainHandler.post(task);
            return Arguments.makeNativeMap(task.get(SYNC_WAIT_MS, TimeUnit.MILLISECONDS));
        } catch (Exception error) {
            return null;
        }
    }

    @ReactMethod
    public void getRoots(Promise promise) {
        WritableArray roots = Arguments.createArray();
        for (String root : ROOTS) {
            roots.pushString(root);
        }
        promise.resolve(roots);
    }

    /** The object of a root now; null when the root has no object now. UI thread. */
    private Object objectForRoot(String root) {
        Activity activity = getCurrentActivity();
        Window window = activity == null ? null : activity.getWindow();
        View decor = window == null ? null : window.peekDecorView();
        Context themed = activity != null ? activity : reactContext;
        Display display = null;
        if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                display = activity.getDisplay();
            } catch (RuntimeException ignored) {
                display = null;
            }
        }
        if (display == null) {
            DisplayManager displays = (DisplayManager) reactContext.getSystemService(Context.DISPLAY_SERVICE);
            display = displays == null ? null : displays.getDisplay(Display.DEFAULT_DISPLAY);
        }
        switch (root) {
            case "display":
                return display;
            case "displayMode":
                return display == null ? null : display.getMode();
            case "windowMetrics":
                return activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                        ? activity.getWindowManager().getCurrentWindowMetrics() : null;
            case "maximumWindowMetrics":
                return activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                        ? activity.getWindowManager().getMaximumWindowMetrics() : null;
            case "configuration":
                return themed.getResources().getConfiguration();
            case "insets":
                return decor == null ? null : decor.getRootWindowInsets();
            case "displayCutout":
                return decor == null || decor.getRootWindowInsets() == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P
                        ? null : decor.getRootWindowInsets().getDisplayCutout();
            case "displayMetrics":
                return themed.getResources().getDisplayMetrics();
            case "window":
                return window;
            case "decorView":
                return decor;
            case "powerManager":
                return reactContext.getSystemService(Context.POWER_SERVICE);
            default:
                return null;
        }
    }

    /**
     * One public property of one of the roots, by its name. Always resolves: {available, value, type} or
     * {available: false, reason}.
     */
    @ReactMethod
    public void read(Dynamic root, Dynamic name, Promise promise) {
        Object rootValue = root != null && root.getType() == ReadableType.String ? root.asString() : null;
        Object nameValue = name != null && name.getType() == ReadableType.String ? name.asString() : null;
        if (root != null) {
            root.recycle();
        }
        if (name != null) {
            name.recycle();
        }
        final Object propertyName = nameValue;
        if (!(rootValue instanceof String) || !ROOTS.contains(rootValue)) {
            Map<String, Object> refused = new HashMap<>();
            refused.put("available", false);
            refused.put("reason", ScreenFactsReader.REASON_UNKNOWN_ROOT);
            promise.resolve(Arguments.makeNativeMap(refused));
            return;
        }
        final String rootName = (String) rootValue;
        UiThreadUtil.runOnUiThread(() -> {
            Map<String, Object> result;
            try {
                if ("build".equals(rootName)) {
                    result = ScreenFactsReader.DEFAULT.readStatic(Build.class, propertyName);
                } else if ("buildVersion".equals(rootName)) {
                    result = ScreenFactsReader.DEFAULT.readStatic(Build.VERSION.class, propertyName);
                } else {
                    // the name is checked first: a name that is not valid is refused as such, with or without an object
                    result = ScreenFactsReader.DEFAULT.read(objectForRoot(rootName), propertyName);
                }
            } catch (RuntimeException error) {
                result = new HashMap<>();
                result.put("available", false);
                result.put("reason", ScreenFactsReader.REASON_EXCEPTION);
            }
            promise.resolve(Arguments.makeNativeMap(result));
        });
    }

    /** iOS has rules that JS can give values for. Android has none of them: nothing is stored. */
    @ReactMethod
    public void getLayoutRules(Promise promise) {
        WritableMap result = Arguments.createMap();
        result.putBoolean("supported", false);
        result.putMap("stored", Arguments.createMap());
        promise.resolve(result);
    }

    @ReactMethod
    public void setLayoutRules(Dynamic rules, Promise promise) {
        if (rules != null) {
            rules.recycle();
        }
        getLayoutRules(promise);
    }
}
