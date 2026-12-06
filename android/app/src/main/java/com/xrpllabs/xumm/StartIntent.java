package com.xrpllabs.xumm;

/**
 * Which new intent the launch activity keeps as "the intent that started the app" (issue 728).
 *
 * React Native delivers a new intent to the JavaScript only when it has a context. Without a context it drops
 * the intent. The activity then keeps it: the JavaScript reads the intent of the activity at its start (the
 * opened notification, the link). With a context nothing is kept: the intent was delivered, and a kept copy
 * would be read a second time at the next start of the JavaScript.
 *
 * Only an intent that carries something to open is kept: the id of a notification, or a link. A plain start
 * (the launcher, the recents list) carries nothing, and it must not take the place of an intent of the
 * activity that is still to be read (a tap on a notification that the user did not unlock for yet).
 */
public final class StartIntent {
    private StartIntent() {}

    public static boolean keepForStart(boolean carriesSomethingToOpen, boolean reactContextUp) {
        return carriesSomethingToOpen && !reactContextUp;
    }

    // The JavaScript read the intent that started this task (after an unlock): its notification or link was
    // handled, or will be in this process. For the process; the activity keeps it in its saved state.
    private static volatile boolean read = false;

    /** A new activity: `readBefore` is the value of its saved state (false for a new task). */
    public static void startOfActivity(boolean readBefore) {
        read = readBefore;
    }

    /** The JavaScript read what started the app (LocalNotificationModule.startIntentRead). */
    public static void markRead() {
        read = true;
    }

    public static boolean wasRead() {
        return read;
    }

    /**
     * The system ended the process and makes the activity again: the activity gets the intent that FIRST started
     * its task, with the notification or the link of that moment. When the JavaScript read that intent in an
     * earlier process, it is old: it must not be handled a second time (the user would see an old request again).
     * When it was not read yet (the app was never unlocked after that start), it stays: it is still to be handled.
     */
    public static boolean oldOnRestore(boolean restored, boolean readBefore) {
        return restored && readBefore;
    }
}
