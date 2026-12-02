package libs.security.authentication.Passkey;

import android.app.Activity;
import android.content.Context;
import android.os.Build;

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

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.module.annotations.ReactModule;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;

import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Passkeys for JS: isSupported, isPrfSupported, create, get (docs/passkeys.md). WebAuthn JSON in and out, through
 * Credential Manager. The constructor only keeps the context: nothing else runs until JS calls a method.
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
    private final AtomicBoolean busy = new AtomicBoolean(false);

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

    @ReactMethod
    public void create(String requestJson, Promise promise) {
        if (!supported()) {
            promise.reject(PasskeyErrors.NOT_SUPPORTED, "Passkeys need Android 9 or later with a passkey provider");
            return;
        }

        final CreatePublicKeyCredentialRequest request;
        try {
            request = new CreatePublicKeyCredentialRequest(requestJson == null ? "" : requestJson);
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

        try {
            CredentialManager.create(reactContext).createCredentialAsync(
                    activity,
                    request,
                    null,
                    callbackExecutor,
                    new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                        @Override
                        public void onResult(CreateCredentialResponse response) {
                            busy.set(false);
                            if (response instanceof CreatePublicKeyCredentialResponse) {
                                promise.resolve(
                                        ((CreatePublicKeyCredentialResponse) response).getRegistrationResponseJson());
                            } else {
                                promise.reject(PasskeyErrors.FAILED, "The provider gave another kind of credential");
                            }
                        }

                        @Override
                        public void onError(@NonNull CreateCredentialException e) {
                            busy.set(false);
                            promise.reject(PasskeyErrors.fromError(e.getType(), e.getMessage()), describe(e.getType(), e));
                        }
                    }
            );
        } catch (Throwable e) {
            busy.set(false);
            promise.reject(PasskeyErrors.FAILED, describe(null, e));
        }
    }

    @ReactMethod
    public void get(String requestJson, boolean preferImmediatelyAvailable, Promise promise) {
        if (!supported()) {
            promise.reject(PasskeyErrors.NOT_SUPPORTED, "Passkeys need Android 9 or later with a passkey provider");
            return;
        }

        final GetCredentialRequest request;
        try {
            request = new GetCredentialRequest.Builder()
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

        try {
            CredentialManager.create(reactContext).getCredentialAsync(
                    (Context) activity,
                    request,
                    null,
                    callbackExecutor,
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(GetCredentialResponse response) {
                            busy.set(false);
                            Credential credential = response.getCredential();
                            if (credential instanceof PublicKeyCredential) {
                                promise.resolve(((PublicKeyCredential) credential).getAuthenticationResponseJson());
                            } else {
                                promise.reject(PasskeyErrors.FAILED, "The provider gave another kind of credential");
                            }
                        }

                        @Override
                        public void onError(@NonNull GetCredentialException e) {
                            busy.set(false);
                            promise.reject(PasskeyErrors.fromError(e.getType(), e.getMessage()), describe(e.getType(), e));
                        }
                    }
            );
        } catch (Throwable e) {
            busy.set(false);
            promise.reject(PasskeyErrors.FAILED, describe(null, e));
        }
    }

    private static String describe(String type, Throwable e) {
        String message = e.getMessage();
        String name = type != null ? type : e.getClass().getSimpleName();
        return message == null || message.isEmpty() ? name : name + ": " + message;
    }
}
