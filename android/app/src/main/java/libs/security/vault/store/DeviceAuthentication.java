package libs.security.vault.store;

import android.app.Activity;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import androidx.lifecycle.Lifecycle;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.UiThreadUtil;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The system prompt for a device authentication (biometrics or the device credential), for an item or a
 * hardware-bound key of the vault store that needs it (docs/vault-store.md).
 *
 * After a success the Keystore lets the key work for VaultStoreAndroid.AUTH_VALIDITY_SECONDS.
 * No listener is registered and nothing is kept between calls.
 */
public final class DeviceAuthentication {
    private DeviceAuthentication() {
    }

    public interface Result {
        /** @param code null after a successful authentication, else AUTH_CANCELLED, AUTH_FAILED or AUTH_NOT_AVAILABLE */
        void done(String code, int systemCode, String systemMessage);
    }

    static String codeFor(int biometricError) {
        switch (biometricError) {
            case BiometricPrompt.ERROR_USER_CANCELED:
            case BiometricPrompt.ERROR_NEGATIVE_BUTTON:
            case BiometricPrompt.ERROR_CANCELED:
                return VaultStoreCore.AUTH_CANCELLED;
            case BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL:
            case BiometricPrompt.ERROR_NO_BIOMETRICS:
            case BiometricPrompt.ERROR_HW_NOT_PRESENT:
                return VaultStoreCore.AUTH_NOT_AVAILABLE;
            default:
                return VaultStoreCore.AUTH_FAILED;
        }
    }

    static int authenticators() {
        // "biometrics or the device credential". Before Android 11 the strong class cannot be mixed with the
        // device credential in one prompt.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                : BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    }

    /** Shows the prompt. The result comes once, on the main thread. */
    public static void authenticate(ReactApplicationContext context, String title, Result result) {
        final AtomicBoolean settled = new AtomicBoolean(false);
        UiThreadUtil.runOnUiThread(() -> {
            try {
                Activity activity = context.getCurrentActivity();
                if (!(activity instanceof FragmentActivity)) {
                    result.done(VaultStoreCore.AUTH_FAILED, 0, "no activity");
                    return;
                }
                FragmentActivity fragmentActivity = (FragmentActivity) activity;
                if (fragmentActivity.isFinishing() || fragmentActivity.isDestroyed()
                        || !fragmentActivity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)
                        || fragmentActivity.getSupportFragmentManager().isStateSaved()) {
                    result.done(VaultStoreCore.AUTH_FAILED, 0, "the app is not in front");
                    return;
                }
                BiometricPrompt prompt = new BiometricPrompt(fragmentActivity, ContextCompat.getMainExecutor(fragmentActivity),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationError(int code, @NonNull CharSequence message) {
                                if (settled.compareAndSet(false, true)) {
                                    result.done(codeFor(code), code, String.valueOf(message));
                                }
                            }

                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult authentication) {
                                if (settled.compareAndSet(false, true)) {
                                    result.done(null, 0, null);
                                }
                            }
                        });
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title == null || title.isEmpty() ? "Authenticate" : title)
                        .setAllowedAuthenticators(authenticators())
                        .setConfirmationRequired(false)
                        .build();
                prompt.authenticate(info);
            } catch (RuntimeException error) {
                if (settled.compareAndSet(false, true)) {
                    result.done(VaultStoreCore.AUTH_FAILED, 0, error.getClass().getName());
                }
            }
        });
    }
}
