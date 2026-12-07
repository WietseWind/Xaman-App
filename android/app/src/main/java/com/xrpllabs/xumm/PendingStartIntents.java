package com.xrpllabs.xumm;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.UUID;
import libs.notification.NotificationOpen;

/** Accessed on the activity thread. Keep only the fields read by Linking and Firebase. */
final class PendingStartIntents {
    private static final String STATE = "xaman.pendingStarts";
    private static final String LEGACY_READ = "xaman.startIntentRead";
    private final ArrayDeque<Bundle> pending = new ArrayDeque<>();

    void restore(Intent initial, Bundle state) {
        if (state != null && state.containsKey(STATE)) {
            ArrayList<Bundle> saved = state.getParcelableArrayList(STATE);
            if (saved != null) pending.addAll(saved);
        } else if (state == null || !state.getBoolean(LEGACY_READ, false)) {
            add(initial);
        }
    }

    void save(Bundle state) {
        state.putParcelableArrayList(STATE, new ArrayList<>(pending));
    }

    boolean add(Intent intent) {
        if (intent == null) return false;
        try {
            Bundle extras = intent.getExtras();
            Object id = extras == null ? null : extras.get(NotificationOpen.KEY_MESSAGE_ID);
            if (!(id instanceof String) && extras != null) id = extras.get(NotificationOpen.KEY_MESSAGE_ID_OLD);
            String action = intent.getAction();
            boolean link = (Intent.ACTION_VIEW.equals(action) ||
                    android.nfc.NfcAdapter.ACTION_NDEF_DISCOVERED.equals(action)) && intent.getData() != null;
            boolean notification = id instanceof String && !((String) id).isEmpty();
            if (!StartIntent.carriesSomethingToOpen(action, intent.getData() != null, id, null)) return false;
            Bundle record = new Bundle();
            record.putString("key", UUID.randomUUID().toString());
            if (link) {
                record.putString("action", action);
                record.putString("url", intent.getDataString());
            }
            if (notification) record.putString("messageId", (String) id);
            pending.add(record);
            return true;
        } catch (RuntimeException ignored) {
            // A malformed parcel cannot replace a tap already waiting for unlock.
            return false;
        }
    }

    Bundle first() {
        return pending.peek();
    }

    boolean read(String key) {
        if (first() == null || !first().getString("key").equals(key)) return false;
        pending.remove();
        return true;
    }

    void deferMessage(String key) {
        Bundle head = first();
        if (!read(key)) return;
        // The link (if present) was delivered. Firebase has no message for this id yet.
        head.remove("action");
        head.remove("url");
        pending.add(head);
    }

    // The messaging library resolves a message by id from the live intent. Give it only the head.
    Intent liveIntent(Intent original) {
        Intent live = withoutOpenFields(original);
        Bundle head = first();
        if (head != null) {
            if (head.containsKey("messageId")) live.putExtra(NotificationOpen.KEY_MESSAGE_ID, head.getString("messageId"));
            if (head.containsKey("url")) {
                live.setAction(head.getString("action"));
                live.setData(Uri.parse(head.getString("url")));
            }
        }
        return live;
    }

    static Intent withoutOpenFields(Intent source) {
        if (source == null) return new Intent();
        try {
            Intent copy = new Intent(source);
            copy.removeExtra(NotificationOpen.KEY_MESSAGE_ID);
            copy.removeExtra(NotificationOpen.KEY_MESSAGE_ID_OLD);
            if (Intent.ACTION_VIEW.equals(copy.getAction()) ||
                    android.nfc.NfcAdapter.ACTION_NDEF_DISCOVERED.equals(copy.getAction())) {
                copy.setDataAndType(null, copy.getType());
            }
            return copy;
        } catch (RuntimeException ignored) {
            return new Intent();
        }
    }
}
