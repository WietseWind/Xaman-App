package com.xrpllabs.xumm;

/**
 * Which new intent the launch activity keeps as "the intent that started the app" (issue 728).
 *
 * React Native delivers a new intent to the JavaScript only when it has a context. Without a context it drops
 * the intent. The activity then keeps it: the JavaScript reads the intent of the activity at its start (the
 * opened notification, the link). With a context nothing is kept: the intent was delivered, and a kept copy
 * would be read a second time at the next start of the JavaScript.
 */
public final class StartIntent {
    private StartIntent() {}

    public static boolean keepForStart(boolean hasIntent, boolean reactContextUp) {
        return hasIntent && !reactContextUp;
    }
}
