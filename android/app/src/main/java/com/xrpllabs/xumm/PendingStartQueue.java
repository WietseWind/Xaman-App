package com.xrpllabs.xumm;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The rules of the links and notification taps that wait for the JavaScript (issue 739), with no Android type:
 * JVM tests in PendingStartQueueTest. PendingStartIntents reads the fields from an intent and keeps the entries
 * in the saved state of the activity.
 *
 * The saved state of an activity must stay small, and every field here comes from outside the app:
 * - at most MAX_ENTRIES entries wait; one more drops the oldest;
 * - a link longer than MAX_URL or a message id longer than MAX_MESSAGE_ID is not kept;
 * - a message id for which the messaging library has no message leaves after MAX_MESSAGE_MISSES reads.
 */
final class PendingStartQueue {
    static final int MAX_ENTRIES = 16;
    static final int MAX_URL = 4096;
    static final int MAX_MESSAGE_ID = 512;
    static final int MAX_MESSAGE_MISSES = 3;

    static final class Entry {
        final String key;
        /** The action of a link (VIEW or NDEF_DISCOVERED), with `url`; both null when there is no link. */
        String action;
        String url;
        /** The id of an opened notification, or null. */
        final String messageId;
        /** How many times the JavaScript read this entry and the messaging library had no message for the id. */
        int misses;

        Entry(String key, String action, String url, String messageId, int misses) {
            this.key = key;
            this.action = action;
            this.url = url;
            this.messageId = messageId;
            this.misses = misses;
        }

        /** The entry has the form of one that this class made (a saved state can hold anything). */
        boolean valid() {
            boolean link = url != null;
            boolean notification = messageId != null && !messageId.isEmpty();
            if (key == null || key.isEmpty() || key.length() > MAX_MESSAGE_ID) return false;
            if (!link && !notification) return false;
            if (link && (url.length() > MAX_URL || !StartIntent.isLinkAction(action))) return false;
            if (!link && action != null) return false;
            if (notification && messageId.length() > MAX_MESSAGE_ID) return false;
            return misses >= 0 && misses < MAX_MESSAGE_MISSES;
        }
    }

    private final ArrayDeque<Entry> pending = new ArrayDeque<>();

    /**
     * What an intent gives to open, or null: nothing to open (StartIntent.carriesSomethingToOpen), or a link or
     * a message id that is too long. An intent that is too long is not kept in parts: its link without its
     * notification (or the reverse) is not what the sender asked for.
     *
     * @param action       the action of the intent, or null
     * @param url          the data of the intent as a string, or null
     * @param messageId    the extra "google.message_id", of any type, or null
     * @param messageIdOld the extra "message_id", of any type, or null
     */
    static Entry from(String action, String url, Object messageId, Object messageIdOld) {
        if (!StartIntent.carriesSomethingToOpen(action, url != null, messageId, messageIdOld)) return null;
        // (the messaging library takes the first key when it holds a string, else the second key)
        Object id = messageId instanceof String ? messageId : messageIdOld;
        boolean notification = id instanceof String && !((String) id).isEmpty();
        boolean link = url != null && StartIntent.isLinkAction(action);
        if (link && url.length() > MAX_URL) return null;
        if (notification && ((String) id).length() > MAX_MESSAGE_ID) return null;
        return new Entry(UUID.randomUUID().toString(), link ? action : null, link ? url : null,
                notification ? (String) id : null, 0);
    }

    /**
     * The start of an activity.
     *
     * @param saved      the list of the saved state; null when the saved state has no list (a new task, or the
     *                   state of a build from before this list)
     * @param restored   the activity has a saved state
     * @param legacyRead the mark of a build from before this list: the JavaScript read the first intent
     * @param initial    what the intent of the activity gives to open (`from`), or null
     */
    void restore(List<Entry> saved, boolean restored, boolean legacyRead, Entry initial) {
        pending.clear();
        if (saved != null) {
            // The list is the truth: the first intent of the task is in it, or it was read.
            for (Entry entry : saved) {
                if (entry != null && entry.valid()) add(entry);
            }
        } else if (!restored || !legacyRead) {
            add(initial);
        }
    }

    boolean add(Entry entry) {
        if (entry == null) return false;
        pending.add(entry);
        while (pending.size() > MAX_ENTRIES) pending.remove();
        return true;
    }

    Entry first() {
        return pending.peek();
    }

    List<Entry> entries() {
        return new ArrayList<>(pending);
    }

    /** The JavaScript handled the head. A key that is not the key of the head changes nothing. */
    boolean read(String key) {
        Entry head = pending.peek();
        if (head == null || key == null || !head.key.equals(key)) return false;
        pending.remove();
        return true;
    }

    /**
     * The JavaScript read the head, and the messaging library had no message for its id (yet). The link, if
     * there was one, was delivered. The id goes to the end of the line, for a next read; after
     * MAX_MESSAGE_MISSES reads without a message it leaves.
     */
    void deferMessage(String key) {
        Entry head = pending.peek();
        if (!read(key)) return;
        head.action = null;
        head.url = null;
        head.misses += 1;
        if (head.messageId == null || head.misses >= MAX_MESSAGE_MISSES) return;
        pending.add(head);
    }
}
