package libs.ui;

import android.app.Activity;
import android.app.Dialog;

import androidx.fragment.app.DialogFragment;
import androidx.fragment.app.Fragment;
import androidx.fragment.app.FragmentActivity;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * The dialogs of the app that are a window of their own (an alert of React Native, the prompt, the
 * action sheet). Such a window is over every screen of the app, also over the lock screen, so the
 * app closes them when it locks. A dialog that is closed this way gives its "dismissed" / "cancel"
 * answer to JavaScript, never the answer of a button.
 */
public final class OpenDialogs {
    private static final Set<Dialog> dialogs = Collections.newSetFromMap(new WeakHashMap<Dialog, Boolean>());

    private OpenDialogs() {}

    /** A dialog that is shown with no fragment (the action sheet). */
    public static void register(Dialog dialog) {
        synchronized (dialogs) {
            dialogs.add(dialog);
        }
    }

    /**
     * Closes the dialog fragments of the activity (the alerts of React Native, the prompt) and the
     * registered dialogs. On the UI thread.
     *
     * @return the number of dialogs that were closed
     */
    public static int closeAll(Activity activity) {
        int closed = 0;
        if (activity instanceof FragmentActivity) {
            ArrayList<Fragment> fragments =
                    new ArrayList<>(((FragmentActivity) activity).getSupportFragmentManager().getFragments());
            for (Fragment fragment : fragments) {
                if (fragment instanceof DialogFragment) {
                    ((DialogFragment) fragment).dismissAllowingStateLoss();
                    closed += 1;
                }
            }
        }
        ArrayList<Dialog> open;
        synchronized (dialogs) {
            open = new ArrayList<>(dialogs);
            dialogs.clear();
        }
        for (Dialog dialog : open) {
            if (dialog != null && dialog.isShowing()) {
                // (cancel: the listener of the dialog gives the "cancel" answer to JavaScript)
                dialog.cancel();
                closed += 1;
            }
        }
        return closed;
    }
}
