package libs.security.vault.store;

import android.app.Activity;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;
import androidx.fragment.app.FragmentActivity;
import androidx.fragment.app.FragmentManager;
import androidx.lifecycle.Lifecycle;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.UiThreadUtil;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The system prompt for a device authentication (biometrics or the device credential), for an item or a
 * hardware-bound key of the vault store that needs it (docs/vault-store.md).
 *
 * After a success the Keystore lets the key work for VaultStoreAndroid.AUTH_VALIDITY_SECONDS.
 * Nothing is kept between calls: the one listener (of the fragment of the prompt) is there only while the
 * prompt of a call shows.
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
        // device credential in one prompt, so the prompt also takes a biometric of the weak class there (a face
        // unlock without secure hardware). That one does not open a Keystore key: the call then rejects with
        // AUTH_FAILED after the prompt, and the user must use the device credential or a fingerprint.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                : BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    }

    /** The value of Result.done when the prompt went away and gave no result (see authenticate). */
    public static final String ENDED_WITHOUT_RESULT = "ENDED_WITHOUT_RESULT";

    // the tag that androidx.biometric 1.1.0 gives its fragment (BiometricPrompt.BIOMETRIC_FRAGMENT_TAG)
    private static final String PROMPT_FRAGMENT_TAG = "androidx.biometric.BiometricFragment";
    private static final long ENDED_GRACE_MS = 1000;

    /**
     * Shows the prompt. The result comes once, on the main thread.
     *
     * One Activity has one prompt and one callback (the view model of androidx.biometric): a second prompt
     * does not show, and it takes the callback of the first. So:
     * - when a prompt already shows on the Activity (the one of the biometric module of the app), nothing is
     *   started and the result is AUTH_FAILED with the text "another authentication prompt is showing";
     * - when the prompt of this call goes away and no callback came (another prompt took the callback, or the
     *   Activity was destroyed), the result is ENDED_WITHOUT_RESULT: the caller tries the key once more.
     */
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
                FragmentManager fragments = fragmentActivity.getSupportFragmentManager();
                if (fragmentActivity.isFinishing() || fragmentActivity.isDestroyed()
                        || !fragmentActivity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)
                        || fragments.isStateSaved()) {
                    result.done(VaultStoreCore.AUTH_FAILED, 0, "the app is not in front");
                    return;
                }
                if (fragments.findFragmentByTag(PROMPT_FRAGMENT_TAG) != null) {
                    // do not make a BiometricPrompt: that alone would take the callback of the prompt that shows
                    result.done(VaultStoreCore.AUTH_FAILED, 0, "another authentication prompt is showing");
                    return;
                }
                final FragmentManager.FragmentLifecycleCallbacks[] watch = new FragmentManager.FragmentLifecycleCallbacks[1];
                final Runnable stopWatch = () -> {
                    if (watch[0] != null) {
                        fragments.unregisterFragmentLifecycleCallbacks(watch[0]);
                        watch[0] = null;
                    }
                };
                watch[0] = new FragmentManager.FragmentLifecycleCallbacks() {
                    @Override
                    public void onFragmentDetached(@NonNull FragmentManager manager, @NonNull Fragment fragment) {
                        if (!PROMPT_FRAGMENT_TAG.equals(fragment.getTag())) {
                            return;
                        }
                        stopWatch.run();
                        if (fragmentActivity.isChangingConfigurations()) {
                            // the prompt goes on in the new Activity object, with the same callback
                            return;
                        }
                        // a result that is on its way comes first
                        new Handler(Looper.getMainLooper()).postDelayed(() -> {
                            if (settled.compareAndSet(false, true)) {
                                result.done(ENDED_WITHOUT_RESULT, 0, "the prompt ended without a result");
                            }
                        }, ENDED_GRACE_MS);
                    }
                };
                fragments.registerFragmentLifecycleCallbacks(watch[0], false);
                BiometricPrompt prompt = new BiometricPrompt(fragmentActivity, ContextCompat.getMainExecutor(fragmentActivity),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationError(int code, @NonNull CharSequence message) {
                                if (settled.compareAndSet(false, true)) {
                                    stopWatch.run();
                                    result.done(codeFor(code), code, String.valueOf(message));
                                }
                            }

                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult authentication) {
                                if (settled.compareAndSet(false, true)) {
                                    stopWatch.run();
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
