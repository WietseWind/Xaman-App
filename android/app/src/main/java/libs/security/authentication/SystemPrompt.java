package libs.security.authentication;

import androidx.fragment.app.Fragment;
import androidx.fragment.app.FragmentActivity;

/**
 * The system authentication prompt of an Activity (androidx.biometric 1.1.0).
 *
 * One Activity has one prompt and one callback: both are in a view model of the Activity. A second
 * BiometricPrompt on the same Activity does not show, and it takes the callback of the first: the code that
 * made the second prompt then gets the result of the first one. So every part of the app that shows a prompt
 * (the biometric module; the vault store, whose prompt also accepts the device credential) must start nothing
 * while a prompt shows.
 */
public final class SystemPrompt {
    private SystemPrompt() {
    }

    /** The tag that androidx.biometric gives its fragment (BiometricPrompt.BIOMETRIC_FRAGMENT_TAG, private). */
    public static final String FRAGMENT_TAG = "androidx.biometric.BiometricFragment";

    /** True while a prompt of androidx.biometric shows on this Activity. Call on the main thread. */
    public static boolean isShowing(FragmentActivity activity) {
        Fragment fragment = activity.getSupportFragmentManager().findFragmentByTag(FRAGMENT_TAG);
        // the library removes its fragment when the prompt ends
        return fragment != null && fragment.isAdded() && !fragment.isRemoving();
    }
}
