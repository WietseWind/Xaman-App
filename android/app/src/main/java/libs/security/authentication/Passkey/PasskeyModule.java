package libs.security.authentication.Passkey;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PublicKeyCredential;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialException;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.module.annotations.ReactModule;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;

import java.util.concurrent.Executor;

/**
 * Passkeys for JS: isSupported, isPrfSupported, isLargeBlobSupported, create, get, cancel (docs/passkeys.md).
 * WebAuthn JSON in and out, through Credential Manager. The constructor only keeps the context: nothing else runs until JS
 * calls a method.
 *
 * The passkey provider reads the whole request (also the extensions and authenticatorAttachment) and decides what
 * it can do: this module passes the JSON on and the answer back, unchanged.
 *
 * A rejection has the error value as its code. When Credential Manager gave the error, its raw values are in
 * userInfo ({ platform: "android", type, message }), so that JS can correct the error value.
 *
 * Only the callback methods of Credential Manager (createCredentialAsync, getCredentialAsync) are used. Its suspend
 * methods need a newer kotlinx-coroutines than the 1.5.2 this app pins for the Tangem SDK.
 */
@ReactModule(name = PasskeyModule.NAME)
public class PasskeyModule extends ReactContextBaseJavaModule {
    public static final String NAME = "PasskeyModule";

    // Passkeys: Android 9. Android 9 to 13 go through Google Play services, Android 14 and later through the system.
    private static final int MIN_SDK = Build.VERSION_CODES.P;
    private static final int FRAMEWORK_SDK = 34;
    // The Google Play services version from which androidx.credentials uses it (CredentialProviderPlayServicesImpl)
    private static final int MIN_PLAY_SERVICES_VERSION = 230815045;

    // how long the system gets to answer after the module asked it to close the sheet
    private static final long CLOSE_GRACE_MS = 1000;

    private final ReactApplicationContext reactContext;
    private final Executor callbackExecutor = UiThreadUtil::runOnUiThread;
    // the open request: one at a time, answered once
    private final PasskeyRequestSlot slot = new PasskeyRequestSlot();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    // the signal of the open request, when the system can close its sheet on it (Android 14 and later)
    private volatile CancellationSignal activeSignal;

    public PasskeyModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
    }

    /** The promise of a request as the answer of the slot. */
    private static PasskeyRequestSlot.Answer answer(final Promise promise) {
        return new PasskeyRequestSlot.Answer() {
            @Override
            public void resolve(String response) {
                promise.resolve(response);
            }

            @Override
            public void reject(String code, String message, Object raw) {
                if (raw instanceof WritableMap) {
                    promise.reject(code, message, (WritableMap) raw);
                } else {
                    promise.reject(code, message);
                }
            }
        };
    }

    /**
     * True when requests go to the Credential Manager of the system (Android 14 and later). The system closes its
     * sheet when the request is cancelled. On Android 9 to 13 the requests go to Google Play services, whose sheet
     * the app cannot close: androidx.credentials 1.3.0 only looks at the cancellation signal before it starts and
     * before it gives the result, and then drops the result.
     */
    private boolean systemCredentialManager() {
        try {
            return Build.VERSION.SDK_INT >= FRAMEWORK_SDK && reactContext.getSystemService("credential") != null;
        } catch (Throwable e) {
            return false;
        }
    }

    /**
     * Ends the open request from the module's side (cancel(), the time limit), where the system can close its
     * sheet. The request is answered with the code: by the system's own answer, or after a short time when no
     * answer comes. False: nothing is open, or this Android version cannot close the sheet (the request stays
     * open and gives its real result when the user ends the sheet: no result is dropped).
     */
    private boolean end(final String code, final String message) {
        if (!systemCredentialManager()) {
            return false;
        }
        final PasskeyRequestSlot.Pending pending = slot.markEnding(code, message);
        if (pending == null) {
            return false;
        }
        final CancellationSignal signal = activeSignal;
        if (signal != null) {
            try {
                signal.cancel();
            } catch (Throwable e) {
                // the forced end below answers the request in any case
            }
        }
        mainHandler.postDelayed(() -> slot.reject(pending, code, message, null), CLOSE_GRACE_MS);
        return true;
    }

    /** The time limit JS gave ("timeoutMs" of the settings), or 0. */
    private static long timeoutMs(ReadableMap settings) {
        if (settings == null || !settings.hasKey("timeoutMs") || settings.getType("timeoutMs") != ReadableType.Number) {
            return 0;
        }
        double value = settings.getDouble("timeoutMs");
        return value > 0 ? (long) value : 0;
    }

    private void startTimeLimit(final PasskeyRequestSlot.Pending pending, long timeoutMs) {
        if (timeoutMs <= 0) {
            return;
        }
        mainHandler.postDelayed(() -> {
            if (slot.current() == pending) {
                end(PasskeyErrors.TIMED_OUT, "No answer within the time limit");
            }
        }, timeoutMs);
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    private boolean supported() {
        if (Build.VERSION.SDK_INT < MIN_SDK) {
            return false;
        }
        try {
            if (Build.VERSION.SDK_INT >= FRAMEWORK_SDK && reactContext.getSystemService("credential") != null) {
                return true;
            }
            return GoogleApiAvailability.getInstance()
                    .isGooglePlayServicesAvailable(reactContext, MIN_PLAY_SERVICES_VERSION) == ConnectionResult.SUCCESS;
        } catch (Throwable e) {
            return false;
        }
    }

    @ReactMethod
    public void isSupported(Promise promise) {
        promise.resolve(supported());
    }

    /**
     * On Android the passkey provider (for example Google Password Manager) decides about the PRF extension, not the
     * system version. True means "ask": the answer is clientExtensionResults.prf of the result.
     */
    @ReactMethod
    public void isPrfSupported(Promise promise) {
        promise.resolve(supported());
    }

    /**
     * As for PRF: the passkey provider decides. The answer is clientExtensionResults.largeBlob of the result.
     */
    @ReactMethod
    public void isLargeBlobSupported(Promise promise) {
        promise.resolve(supported());
    }

    /**
     * settings: { timeoutMs: number } (Android 14 and later, see end()). Which authenticator makes the passkey
     * follows from the request itself (authenticatorSelection.authenticatorAttachment), which the JS wrapper sets.
     */
    @ReactMethod
    public void create(String requestJson, ReadableMap settings, Promise promise) {
        if (!supported()) {
            promise.reject(PasskeyErrors.NOT_SUPPORTED, "Passkeys need Android 9 or later with a passkey provider");
            return;
        }

        final CreatePublicKeyCredentialRequest create;
        try {
            create = new CreatePublicKeyCredentialRequest(requestJson == null ? "" : requestJson);
        } catch (Throwable e) {
            promise.reject(PasskeyErrors.INVALID_OPTIONS, describe("The options cannot be read", e), raw(null, e));
            return;
        }

        final Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject(PasskeyErrors.FAILED, "No activity to show the passkey sheet in");
            return;
        }
        final PasskeyRequestSlot.Pending request = slot.begin(answer(promise));
        if (request == null) {
            promise.reject(PasskeyErrors.IN_PROGRESS, "Another passkey request is open");
            return;
        }

        final CancellationSignal signal = systemCredentialManager() ? new CancellationSignal() : null;
        activeSignal = signal;
        try {
            CredentialManager.create(reactContext).createCredentialAsync(
                    activity,
                    create,
                    signal,
                    callbackExecutor,
                    new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                        @Override
                        public void onResult(CreateCredentialResponse response) {
                            if (response instanceof CreatePublicKeyCredentialResponse) {
                                slot.resolve(request,
                                        ((CreatePublicKeyCredentialResponse) response).getRegistrationResponseJson());
                            } else {
                                slot.reject(request, PasskeyErrors.FAILED,
                                        "The provider gave another kind of credential", null);
                            }
                        }

                        @Override
                        public void onError(@NonNull CreateCredentialException e) {
                            slot.reject(request,
                                    PasskeyErrors.fromError(e.getType(), e.getMessage()),
                                    describe(e.getType(), e),
                                    raw(e.getType(), e));
                        }
                    }
            );
            startTimeLimit(request, timeoutMs(settings));
        } catch (Throwable e) {
            slot.reject(request, PasskeyErrors.FAILED, describe(null, e), raw(null, e));
        }
    }

    /**
     * settings: { preferImmediatelyAvailable: boolean, timeoutMs: number }. "authenticators" is not used on
     * Android: the sheet of the provider offers what the provider has.
     */
    @ReactMethod
    public void get(String requestJson, ReadableMap settings, Promise promise) {
        final boolean preferImmediatelyAvailable = settings != null
                && settings.hasKey("preferImmediatelyAvailable")
                && settings.getType("preferImmediatelyAvailable") == ReadableType.Boolean
                && settings.getBoolean("preferImmediatelyAvailable");

        if (!supported()) {
            promise.reject(PasskeyErrors.NOT_SUPPORTED, "Passkeys need Android 9 or later with a passkey provider");
            return;
        }

        final GetCredentialRequest get;
        try {
            get = new GetCredentialRequest.Builder()
                    .addCredentialOption(new GetPublicKeyCredentialOption(requestJson == null ? "" : requestJson))
                    .setPreferImmediatelyAvailableCredentials(preferImmediatelyAvailable)
                    .build();
        } catch (Throwable e) {
            promise.reject(PasskeyErrors.INVALID_OPTIONS, describe("The options cannot be read", e), raw(null, e));
            return;
        }

        final Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject(PasskeyErrors.FAILED, "No activity to show the passkey sheet in");
            return;
        }
        final PasskeyRequestSlot.Pending request = slot.begin(answer(promise));
        if (request == null) {
            promise.reject(PasskeyErrors.IN_PROGRESS, "Another passkey request is open");
            return;
        }

        final CancellationSignal signal = systemCredentialManager() ? new CancellationSignal() : null;
        activeSignal = signal;
        try {
            CredentialManager.create(reactContext).getCredentialAsync(
                    (Context) activity,
                    get,
                    signal,
                    callbackExecutor,
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(GetCredentialResponse response) {
                            Credential credential = response.getCredential();
                            if (credential instanceof PublicKeyCredential) {
                                slot.resolve(request, ((PublicKeyCredential) credential).getAuthenticationResponseJson());
                            } else {
                                slot.reject(request, PasskeyErrors.FAILED,
                                        "The provider gave another kind of credential", null);
                            }
                        }

                        @Override
                        public void onError(@NonNull GetCredentialException e) {
                            slot.reject(request,
                                    PasskeyErrors.fromError(e.getType(), e.getMessage()),
                                    describe(e.getType(), e),
                                    raw(e.getType(), e));
                        }
                    }
            );
            startTimeLimit(request, timeoutMs(settings));
        } catch (Throwable e) {
            slot.reject(request, PasskeyErrors.FAILED, describe(null, e), raw(null, e));
        }
    }

    /**
     * Close the system sheet of an open create or get; that call then ends with CANCELLED, also when the system
     * does not answer. Resolves false when nothing is open, and on Android 9 to 13: there the sheet is the one of
     * Google Play services, the app cannot close it, and the request stays open until the user ends the sheet (so
     * that a passkey the user makes in it is not lost).
     */
    @ReactMethod
    public void cancel(Promise promise) {
        promise.resolve(end(PasskeyErrors.CANCELLED, "Cancelled by the app"));
    }

    /**
     * The raw values of an error, for JS (the "native" field of a PasskeyError):
     * { platform: "android", type?, message?, class, causes?: [{ class, message? }] }
     * type is the type of a Credential Manager exception; it is not there for another exception.
     */
    private static WritableMap raw(String type, Throwable e) {
        WritableMap map = Arguments.createMap();
        map.putString("platform", "android");
        if (type != null) {
            map.putString("type", type);
        }
        if (e != null) {
            map.putString("class", e.getClass().getName());
            if (e.getMessage() != null) {
                map.putString("message", cut(e.getMessage()));
            }
            WritableArray causes = Arguments.createArray();
            Throwable cause = e.getCause();
            for (int depth = 0; cause != null && depth < 5; depth++) {
                WritableMap entry = Arguments.createMap();
                entry.putString("class", cause.getClass().getName());
                if (cause.getMessage() != null) {
                    entry.putString("message", cut(cause.getMessage()));
                }
                causes.pushMap(entry);
                cause = cause.getCause();
            }
            if (causes.size() > 0) {
                map.putArray("causes", causes);
            }
        }
        return map;
    }

    private static String cut(String text) {
        return text.length() > 500 ? text.substring(0, 500) + "…" : text;
    }

    private static String describe(String type, Throwable e) {
        String message = e.getMessage();
        String name = type != null ? type : e.getClass().getSimpleName();
        return message == null || message.isEmpty() ? name : name + ": " + message;
    }
}
