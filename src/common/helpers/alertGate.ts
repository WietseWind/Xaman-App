/**
 * Dialogs of the system (an alert, a prompt, an action sheet) are a window of their own, over every
 * screen of the app, also over the lock screen. Two rules keep them away from the lock screen:
 *
 * 1. A dialog that code asks for while the app is locked or away waits for the user in the unlocked
 *    app (`lockGate`). `installAlertGate()` (once, at the start of the app) puts that wait in front of
 *    `Alert.alert` and `Alert.prompt` of React Native, so every caller has it; the helpers `Prompt`
 *    and `ActionSheet` use `whenAllowed`. The lock screen has an alert of its own: it uses `alertNow`.
 *
 * 2. A dialog that is open when the app locks is closed (`closeDialogsAtLock`), and its answer is
 *    "no": the `onDismiss` of the caller runs, or with none the handler of its cancel button. Never
 *    another button. The same on Android and iOS (iOS by itself gives no answer for a dialog that is
 *    closed by code; Android gives only `onDismiss`).
 */
import { Alert, AlertButton, AlertOptions } from 'react-native';

import { CloseOpenDialogs } from './app';
import { isUserInApp, whenUserInApp } from './lockGate';

type AlertArguments = Parameters<typeof Alert.alert>;
type PromptArguments = Parameters<typeof Alert.prompt>;

/* Open dialogs ==================================================================== */
interface OpenDialog {
    // an answer was given (a button, a dismiss): nothing more runs for this dialog
    answered: boolean;
    // the "no" of the caller
    onDismiss?: () => void;
    onCancel?: () => void;
}

const openDialogs = new Set<OpenDialog>();
// the app closes the open dialogs now (the lock comes)
let closingAtLock = false;

const answer = (dialog: OpenDialog): boolean => {
    if (dialog.answered) return false;
    dialog.answered = true;
    openDialogs.delete(dialog);
    return true;
};

// the answer "no" for a dialog that the lock closed
const answerNo = (dialog: OpenDialog) => {
    if (!answer(dialog)) return;
    (dialog.onDismiss ?? dialog.onCancel)?.();
};

/**
 * A dialog that is shown now. The caller tells `answered()` when a button gave the answer, and
 * `dismissed()` when the system says the dialog went with no button.
 */
const trackDialog = (no: { onDismiss?: () => void; onCancel?: () => void }) => {
    const dialog: OpenDialog = { answered: false, ...no };
    openDialogs.add(dialog);
    return {
        answered: () => answer(dialog),
        dismissed: () => {
            if (closingAtLock) {
                answerNo(dialog);
            } else if (answer(dialog)) {
                dialog.onDismiss?.();
            }
        },
    };
};

/**
 * The app locks: close the dialogs of the system that are on the screen, each with the answer "no".
 */
const closeDialogsAtLock = async () => {
    closingAtLock = true;
    try {
        await CloseOpenDialogs();
    } finally {
        [...openDialogs].forEach(answerNo);
        // (Android tells the dismiss of each dialog a moment later: it is the same answer)
        setTimeout(() => {
            closingAtLock = false;
        }, 1000);
    }
};

/* React Native's Alert ==================================================================== */
let alertOfReactNative: typeof Alert.alert | undefined;
let promptOfReactNative: typeof Alert.prompt | undefined;

// The same buttons and options, with the answers told to the list of open dialogs. A dialog with no
// buttons of the caller (the plain "OK") has no "no" to give: it is not in the list.
const withAnswers = (
    buttons?: AlertButton[],
    options?: AlertOptions,
): { buttons?: AlertButton[]; options?: AlertOptions } => {
    if (!Array.isArray(buttons) && !options?.onDismiss) return { buttons, options };
    const cancel = Array.isArray(buttons) ? buttons.find((button) => button.style === 'cancel') : undefined;
    const dialog = trackDialog({
        onDismiss: options?.onDismiss,
        onCancel: cancel?.onPress ? () => cancel.onPress!() : undefined,
    });
    return {
        buttons: Array.isArray(buttons)
            ? buttons.map((button) => ({
                  ...button,
                  onPress: (value?: string) => {
                      if (dialog.answered()) button.onPress?.(value);
                  },
              }))
            : buttons,
        options: { ...options, onDismiss: dialog.dismissed },
    };
};

/** An alert that shows now, also while the app is locked. For the lock screen. */
const alertNow = (...args: AlertArguments) => {
    (alertOfReactNative ?? Alert.alert).apply(Alert, args);
};

/** Runs `show` now with the user in the unlocked app, else when the user is there again. */
const whenAllowed = (show: () => void) => {
    if (isUserInApp()) {
        show();
        return;
    }
    whenUserInApp().then(show);
};

const installAlertGate = () => {
    if (alertOfReactNative) return;
    const { alert, prompt } = Alert;
    alertOfReactNative = alert;
    promptOfReactNative = prompt;
    Alert.alert = (title, message, buttons, options) => {
        whenAllowed(() => {
            const tracked = withAnswers(buttons, options);
            alert.call(Alert, title, message, tracked.buttons, tracked.options);
        });
    };
    Alert.prompt = (title, message, callbackOrButtons, type, defaultValue, keyboardType, options) => {
        whenAllowed(() => {
            if (!Array.isArray(callbackOrButtons)) {
                prompt.call(Alert, title, message, callbackOrButtons, type, defaultValue, keyboardType, options);
                return;
            }
            const tracked = withAnswers(callbackOrButtons, options);
            prompt.call(Alert, title, message, tracked.buttons, type, defaultValue, keyboardType, tracked.options);
        });
    };
};

/** For tests: React Native's own functions again, and no open dialog. */
const removeAlertGate = () => {
    openDialogs.clear();
    closingAtLock = false;
    if (!alertOfReactNative) return;
    Alert.alert = alertOfReactNative;
    Alert.prompt = promptOfReactNative!;
    alertOfReactNative = undefined;
    promptOfReactNative = undefined;
};

export type { AlertArguments, PromptArguments };
export { installAlertGate, removeAlertGate, alertNow, whenAllowed, trackDialog, closeDialogsAtLock };
