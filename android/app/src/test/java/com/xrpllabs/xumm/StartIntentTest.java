package com.xrpllabs.xumm;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'com.xrpllabs.xumm.StartIntentTest'
 * The behaviour on a device (issue 728): the system ends the process and keeps the task, then a tap on a
 * notification starts the app again; after the unlock the review of that sign request opens.
 */
public class StartIntentTest {
    @Test
    public void anIntentBeforeReactNativeIsUpIsKeptForTheStart() {
        // the activity was made again for a task the system kept: React Native has no context yet
        assertTrue(StartIntent.keepForStart(true, false));
    }

    @Test
    public void anIntentThatReactNativeDeliversIsNotKept() {
        // the app is alive: the JavaScript gets the intent as an event, and must not read it again at a start
        assertFalse(StartIntent.keepForStart(true, true));
    }

    @Test
    public void noIntentIsNeverKept() {
        assertFalse(StartIntent.keepForStart(false, false));
        assertFalse(StartIntent.keepForStart(false, true));
    }
}
