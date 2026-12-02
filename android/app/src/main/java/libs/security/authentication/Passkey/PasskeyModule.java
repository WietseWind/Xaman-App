package libs.security.authentication.Passkey;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.os.CancellationSignal;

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
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.module.annotations.ReactModule;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;

import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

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

    private final ReactApplicationContext reactContext;
    private final Executor callbackExecutor = UiThreadUtil::runOnUiThread;
    // the open request: one at a time
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private volatile Pending pending;

    /** The promise of the open request: settled once, by the answer of Credential Manager or by cancel(). */
    private final class Pending {
        final Promise promise;
        final CancellationSignal signal = new CancellationSignal();
        private final AtomicBoolean settled = new AtomicBoolean(false);

        Pending(Promise promise) {
            this.promise = promise;
        }

        private boolean settle() {
            if (!settled.compareAndSet(false, true)) {
                return false;
            }
            if (pending == this) {
                pending = null;
            }
            busy.set(false);
            return true;
        }

        void resolve(String response) {
            if (settle()) {
                promise.resolve(response);
            }
        }

        void reject(String code, String message, WritableMap raw) {
            if (settle()) {
                if (raw != null) {
                    promise.reject(code, message, raw);
                } else {
                    promise.reject(code, message);
                }
            }
        }
    }

    public PasskeyModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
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
     * settings: not used on Android. Which authenticator makes the passkey follows from the request itself
     * (authenticatorSelection.authenticatorAttachment), which the JS wrapper sets.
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
            promise.reject(PasskeyErrors.INVALID_OPTIONS, "The options are not a JSON object");
            return;
        }

        final Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject(PasskeyErrors.FAILED, "No activity to show the passkey sheet in");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            promise.reject(PasskeyErrors.IN_PROGRESS, "Another passkey request is open");
            return;
        }

        final Pending request = new Pending(promise);
        pending = request;
        try {
            CredentialManager.create(reactContext).createCredentialAsync(
                    activity,
                    create,
                    request.signal,
                    callbackExecutor,
                    new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                        @Override
                        public void onResult(CreateCredentialResponse response) {
                            if (response instanceof CreatePublicKeyCredentialResponse) {
                                request.resolve(
                                        ((CreatePublicKeyCredentialResponse) response).getRegistrationResponseJson());
                            } else {
                                request.reject(PasskeyErrors.FAILED, "The provider gave another kind of credential", null);
                            }
                        }

                        @Override
                        public void onError(@NonNull CreateCredentialException e) {
                            request.reject(
                                    PasskeyErrors.fromError(e.getType(), e.getMessage()),
                                    describe(e.getType(), e),
                                    raw(e.getType(), e.getMessage()));
                        }
                    }
            );
        } catch (Throwable e) {
            request.reject(PasskeyErrors.FAILED, describe(null, e), null);
        }
    }

    /**
     * settings: { preferImmediatelyAvailable: boolean }. "authenticators" is not used on Android: the sheet of the
     * provider offers what the provider has.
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
            promise.reject(PasskeyErrors.INVALID_OPTIONS, "The options are not a JSON object");
            return;
        }

        final Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject(PasskeyErrors.FAILED, "No activity to show the passkey sheet in");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            promise.reject(PasskeyErrors.IN_PROGRESS, "Another passkey request is open");
            return;
        }

        final Pending request = new Pending(promise);
        pending = request;
        try {
            CredentialManager.create(reactContext).getCredentialAsync(
                    (Context) activity,
                    get,
                    request.signal,
                    callbackExecutor,
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(GetCredentialResponse response) {
                            Credential credential = response.getCredential();
                            if (credential instanceof PublicKeyCredential) {
                                request.resolve(((PublicKeyCredential) credential).getAuthenticationResponseJson());
                            } else {
                                request.reject(PasskeyErrors.FAILED, "The provider gave another kind of credential", null);
                            }
                        }

                        @Override
                        public void onError(@NonNull GetCredentialException e) {
                            request.reject(
                                    PasskeyErrors.fromError(e.getType(), e.getMessage()),
                                    describe(e.getType(), e),
                                    raw(e.getType(), e.getMessage()));
                        }
                    }
            );
        } catch (Throwable e) {
            request.reject(PasskeyErrors.FAILED, describe(null, e), null);
        }
    }

    /**
     * Close the system sheet of an open create or get; that call ends with CANCELLED. Nothing open: no effect.
     */
    @ReactMethod
    public void cancel(Promise promise) {
        final Pending request = pending;
        if (request != null) {
            try {
                request.signal.cancel();
            } catch (Throwable e) {
                // the request is settled below in any case
            }
            request.reject(PasskeyErrors.CANCELLED, "Cancelled by the app", null);
        }
        promise.resolve(null);
    }

    private static WritableMap raw(String type, CharSequence message) {
        WritableMap map = Arguments.createMap();
        map.putString("platform", "android");
        map.putString("type", type);
        if (message != null) {
            map.putString("message", message.toString());
        }
        return map;
    }

    private static String describe(String type, Throwable e) {
        String message = e.getMessage();
        String name = type != null ? type : e.getClass().getSimpleName();
        return message == null || message.isEmpty() ? name : name + ": " + message;
    }
}
