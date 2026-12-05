package libs.utils;

import android.os.SystemClock;

import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.ReactApplicationContext;

/**
 * Writes the leaves of the front into FrontRecord. It listens to the same event that makes React
 * Native's AppState "background" (the pause of the host activity), so the record counts exactly the
 * leaves that JS gets as events. A resume and the end of the activity do not count.
 */
public final class FrontWatch implements LifecycleEventListener {
    private FrontWatch() {
    }

    public static void start(ReactApplicationContext context) {
        context.addLifecycleEventListener(new FrontWatch());
    }

    @Override
    public void onHostPause() {
        FrontRecord.leave(SystemClock.elapsedRealtime() / 1000);
    }

    @Override
    public void onHostResume() {
    }

    @Override
    public void onHostDestroy() {
    }
}
