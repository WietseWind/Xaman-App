package com.xrpllabs.xumm;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'com.xrpllabs.xumm.PendingStartQueueTest'
 * The links and notification taps that wait for the JavaScript (issue 739): what is kept at the start of an
 * activity, the order, the limits. On a device: NotificationLaunchTest (instrumented).
 */
public class PendingStartQueueTest {
    private static final String MAIN = "android.intent.action.MAIN";
    private static final String VIEW = "android.intent.action.VIEW";
    private static final String NFC = "android.nfc.action.NDEF_DISCOVERED";

    private static PendingStartQueue.Entry tap(String id) {
        return PendingStartQueue.from(MAIN, null, id, null);
    }

    private static PendingStartQueue.Entry link(String url) {
        return PendingStartQueue.from(VIEW, url, null, null);
    }

    private static String chars(int count) {
        char[] text = new char[count];
        Arrays.fill(text, 'a');
        return new String(text);
    }

    private static List<String> ids(PendingStartQueue queue) {
        List<String> ids = new ArrayList<>();
        for (PendingStartQueue.Entry entry : queue.entries()) ids.add(entry.messageId != null ? entry.messageId : entry.url);
        return ids;
    }

    /** What the saved state gives back: new objects with the same fields. */
    private static List<PendingStartQueue.Entry> saved(PendingStartQueue queue) {
        List<PendingStartQueue.Entry> copy = new ArrayList<>();
        for (PendingStartQueue.Entry entry : queue.entries()) {
            copy.add(new PendingStartQueue.Entry(entry.key, entry.action, entry.url, entry.messageId, entry.misses));
        }
        return copy;
    }

    // --- what an intent gives ---

    @Test
    public void anIntentGivesItsLinkAndItsMessageId() {
        PendingStartQueue.Entry both = PendingStartQueue.from(VIEW, "xumm://a", "0:1", null);
        assertEquals(VIEW, both.action);
        assertEquals("xumm://a", both.url);
        assertEquals("0:1", both.messageId);
        assertEquals(0, both.misses);
        assertEquals(NFC, PendingStartQueue.from(NFC, "https://xaman.app/", null, null).action);
        // the older key, when the first one holds no string
        assertEquals("0:2", PendingStartQueue.from(MAIN, null, 42, "0:2").messageId);
        // data with another action is no link: only the notification is kept
        PendingStartQueue.Entry notificationOnly = PendingStartQueue.from(MAIN, "xumm://a", "0:1", null);
        assertNull(notificationOnly.url);
        assertNull(notificationOnly.action);
        // each entry has its own key
        assertNotEquals(tap("0:1").key, tap("0:1").key);
    }

    @Test
    public void anIntentWithNothingToOpenGivesNothing() {
        assertNull(PendingStartQueue.from(MAIN, null, null, null));
        assertNull(PendingStartQueue.from(MAIN, "xumm://a", null, null));
        assertNull(PendingStartQueue.from(VIEW, null, null, null));
        assertNull(PendingStartQueue.from(MAIN, null, 42, null));
        assertNull(PendingStartQueue.from(MAIN, null, "", "0:1"));
    }

    @Test
    public void aLinkOrAMessageIdThatIsTooLongIsNotKept() {
        assertEquals(PendingStartQueue.MAX_URL, link(chars(PendingStartQueue.MAX_URL)).url.length());
        assertNull(link(chars(PendingStartQueue.MAX_URL + 1)));
        assertEquals(PendingStartQueue.MAX_MESSAGE_ID, tap(chars(PendingStartQueue.MAX_MESSAGE_ID)).messageId.length());
        assertNull(tap(chars(PendingStartQueue.MAX_MESSAGE_ID + 1)));
        // not in parts: a good link with an id that is too long, and the reverse
        assertNull(PendingStartQueue.from(VIEW, "xumm://a", chars(PendingStartQueue.MAX_MESSAGE_ID + 1), null));
        assertNull(PendingStartQueue.from(VIEW, chars(PendingStartQueue.MAX_URL + 1), "0:1", null));
        // data that is no link has no limit here: it is not kept at all
        assertEquals("0:1", PendingStartQueue.from(MAIN, chars(PendingStartQueue.MAX_URL + 1), "0:1", null).messageId);

        PendingStartQueue queue = new PendingStartQueue();
        assertFalse(queue.add(link(chars(PendingStartQueue.MAX_URL + 1))));
        assertNull(queue.first());
    }

    // --- the start of an activity ---

    @Test
    public void aNewTaskQueuesItsFirstIntent() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.restore(null, false, false, tap("A"));
        assertEquals(Collections.singletonList("A"), ids(queue));
        // (a mark without a saved state can not be: the mark lives in the saved state)
        queue.restore(null, false, true, tap("A"));
        assertEquals(Collections.singletonList("A"), ids(queue));
        // a plain start
        queue.restore(null, false, false, null);
        assertNull(queue.first());
    }

    @Test
    public void aRestoredActivityTakesTheSavedListAndNotItsFirstIntentAgain() {
        PendingStartQueue before = new PendingStartQueue();
        before.restore(null, false, false, tap("A"));
        assertTrue(before.read(before.first().key));
        before.add(tap("B"));
        before.add(link("xumm://c"));

        // the system ended the process: the activity comes again with the intent of tap A
        PendingStartQueue after = new PendingStartQueue();
        after.restore(saved(before), true, false, tap("A"));
        assertEquals(Arrays.asList("B", "xumm://c"), ids(after));
        // the keys are the same: a "finish" of the JavaScript for the head still fits
        assertEquals(before.first().key, after.first().key);

        // an empty saved list: all was read, nothing comes back
        PendingStartQueue empty = new PendingStartQueue();
        empty.restore(new ArrayList<PendingStartQueue.Entry>(), true, false, tap("A"));
        assertNull(empty.first());
    }

    @Test
    public void theReadMarkOfAnOlderBuildStopsTheFirstIntent() {
        // saved by a build from before the list: only the mark "the JavaScript read the start intent"
        PendingStartQueue read = new PendingStartQueue();
        read.restore(null, true, true, tap("A"));
        assertNull(read.first());
        // no mark: the app was never unlocked after that tap, it is still to be opened
        PendingStartQueue unread = new PendingStartQueue();
        unread.restore(null, true, false, tap("A"));
        assertEquals(Collections.singletonList("A"), ids(unread));
        // the list wins over the mark
        PendingStartQueue list = new PendingStartQueue();
        list.restore(saved(unread), true, true, tap("A"));
        assertEquals(Collections.singletonList("A"), ids(list));
    }

    @Test
    public void aSavedStateWithOtherContentIsNotTrusted() {
        List<PendingStartQueue.Entry> saved = new ArrayList<>();
        saved.add(null);
        saved.add(new PendingStartQueue.Entry(null, null, null, "no key", 0));
        saved.add(new PendingStartQueue.Entry("k1", null, null, null, 0));
        saved.add(new PendingStartQueue.Entry("k2", MAIN, "xumm://other-action", null, 0));
        saved.add(new PendingStartQueue.Entry("k3", VIEW, chars(PendingStartQueue.MAX_URL + 1), null, 0));
        saved.add(new PendingStartQueue.Entry("k4", null, null, chars(PendingStartQueue.MAX_MESSAGE_ID + 1), 0));
        saved.add(new PendingStartQueue.Entry("k5", null, null, "spent", PendingStartQueue.MAX_MESSAGE_MISSES));
        saved.add(new PendingStartQueue.Entry("k6", null, null, "negative", -1));
        saved.add(new PendingStartQueue.Entry("k7", VIEW, null, "action without a link", 0));
        saved.add(new PendingStartQueue.Entry("good", VIEW, "xumm://good", "0:1", 1));
        for (int i = 0; i < PendingStartQueue.MAX_ENTRIES + 4; i++) {
            saved.add(new PendingStartQueue.Entry("n" + i, null, null, "m" + i, 0));
        }
        PendingStartQueue queue = new PendingStartQueue();
        queue.restore(saved, true, false, null);
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
        // the newest stay
        assertEquals("m4", queue.first().messageId);

        PendingStartQueue one = new PendingStartQueue();
        one.restore(saved.subList(0, 10), true, false, null);
        assertEquals(1, one.entries().size());
        assertEquals("good", one.first().key);
        assertEquals(1, one.first().misses);
    }

    // --- the order ---

    @Test
    public void entriesAreReadInTheOrderTheyCameAndOnlyTheHeadCanBeRead() {
        PendingStartQueue queue = new PendingStartQueue();
        assertFalse(queue.add(null));
        assertTrue(queue.add(tap("A")));
        assertTrue(queue.add(link("xumm://b")));
        assertTrue(queue.add(tap("C")));
        String a = queue.first().key;
        String b = queue.entries().get(1).key;
        assertFalse(queue.read(b));
        assertFalse(queue.read(null));
        assertFalse(queue.read("another key"));
        assertEquals(Arrays.asList("A", "xumm://b", "C"), ids(queue));
        assertTrue(queue.read(a));
        // a second "finish" for the same entry changes nothing
        assertFalse(queue.read(a));
        assertEquals(Arrays.asList("xumm://b", "C"), ids(queue));
        assertTrue(queue.read(b));
        assertTrue(queue.read(queue.first().key));
        assertNull(queue.first());
        assertFalse(queue.read(a));
    }

    @Test
    public void aMessageWithoutAnAnswerGoesToTheEndWithoutItsLink() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.add(PendingStartQueue.from(VIEW, "xumm://a", "A", null));
        queue.add(tap("B"));
        String a = queue.first().key;
        queue.deferMessage(a);
        assertEquals(Arrays.asList("B", "A"), ids(queue));
        PendingStartQueue.Entry deferred = queue.entries().get(1);
        // the same key, the link was delivered and is gone, one read without a message
        assertEquals(a, deferred.key);
        assertNull(deferred.url);
        assertNull(deferred.action);
        assertEquals(1, deferred.misses);
        // not the head: nothing changes
        queue.deferMessage(a);
        assertEquals(Arrays.asList("B", "A"), ids(queue));
        assertEquals(1, deferred.misses);
    }

    @Test
    public void aLinkWithoutAMessageIsNotPutBack() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.add(link("xumm://a"));
        queue.deferMessage(queue.first().key);
        assertNull(queue.first());
    }

    // --- the limits ---

    @Test
    public void oneMoreThanTheLimitDropsTheOldest() {
        PendingStartQueue queue = new PendingStartQueue();
        for (int i = 0; i < PendingStartQueue.MAX_ENTRIES; i++) assertTrue(queue.add(tap("m" + i)));
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
        String oldest = queue.first().key;
        assertTrue(queue.add(tap("new")));
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
        assertEquals("m1", queue.first().messageId);
        assertEquals("new", queue.entries().get(PendingStartQueue.MAX_ENTRIES - 1).messageId);
        // the JavaScript was busy with the entry that left: its "finish" changes nothing
        assertFalse(queue.read(oldest));
        queue.deferMessage(oldest);
        assertEquals(PendingStartQueue.MAX_ENTRIES, queue.entries().size());
    }

    @Test
    public void aMessageIdThatNeverGetsItsMessageLeavesAfterSomeReads() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.add(tap("lost"));
        String key = queue.first().key;
        for (int read = 1; read < PendingStartQueue.MAX_MESSAGE_MISSES; read++) {
            queue.deferMessage(key);
            assertEquals(Collections.singletonList("lost"), ids(queue));
            assertEquals(read, queue.first().misses);
        }
        queue.deferMessage(key);
        assertNull(queue.first());
    }

    @Test
    public void theCountOfReadsWithoutAMessageSurvivesTheSavedState() {
        PendingStartQueue queue = new PendingStartQueue();
        queue.add(tap("lost"));
        String key = queue.first().key;
        for (int read = 1; read < PendingStartQueue.MAX_MESSAGE_MISSES; read++) {
            queue.deferMessage(key);
            PendingStartQueue next = new PendingStartQueue();
            next.restore(saved(queue), true, false, null);
            queue = next;
            assertEquals(read, queue.first().misses);
        }
        queue.deferMessage(key);
        assertNull(queue.first());
    }
}
