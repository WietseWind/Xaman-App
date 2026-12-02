package libs.security.vault.store;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;

/**
 * The secure key-value store for JS (docs/vault-store.md): the rules of the store, without any Android class,
 * so that the same code runs in the JVM unit tests (android/app/src/test/java/libs/security/vault/store).
 *
 * Where the entries are kept ({@link Entries}: an own preferences file) and how a value is encrypted
 * ({@link Wrapper}: Android Keystore keys) come from VaultStoreAndroid.
 *
 * Namespace: this class only reads and writes entries of its own file, with names that start with "item.",
 * and only asks the wrapper for the key of such an entry. It has no way to name a vault entry, the storage
 * encryption key or the device identifier.
 */
public final class VaultStoreCore {
    /* Error values (the same on iOS) */
    public static final String INVALID_INPUT = "INVALID_INPUT";
    public static final String NOT_FOUND = "NOT_FOUND";
    public static final String ALREADY_EXISTS = "ALREADY_EXISTS";
    public static final String NOT_SUPPORTED = "NOT_SUPPORTED";
    public static final String AUTH_CANCELLED = "AUTH_CANCELLED";
    public static final String AUTH_FAILED = "AUTH_FAILED";
    public static final String AUTH_NOT_AVAILABLE = "AUTH_NOT_AVAILABLE";
    public static final String OPERATION_FAILED = "OPERATION_FAILED";

    /* Limits (the same on iOS) */
    public static final int MAX_KEY_LENGTH = 128;
    public static final int MAX_VALUE_BYTES = 8192;
    public static final int MAX_KEY_ID_LENGTH = 64;

    static final String ENTRY_PREFIX = "item.";

    /** A failure with a stable value for JS and the facts of the native error, when there is one. */
    public static final class Failure extends Exception {
        public final String code;
        public final String nativeClass;
        public final String nativeMessage;

        public Failure(String code, String message) {
            this(code, message, null);
        }

        public Failure(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = code;
            this.nativeClass = cause == null ? null : cause.getClass().getName();
            this.nativeMessage = cause == null ? null : libs.security.crypto.CryptoPrimitives.scrub(cause.getMessage());
        }
    }

    /** The key of an entry can only be used after a device authentication: the module asks for it and tries again. */
    public static final class AuthenticationRequired extends Exception {
        public AuthenticationRequired(Throwable cause) {
            super("device authentication required", cause);
        }
    }

    /** The persistent name-to-text map of the store (an own preferences file on a device). */
    public interface Entries {
        String get(String name);

        void put(String name, String value) throws Exception;

        void remove(String name) throws Exception;

        Set<String> names();
    }

    /** Encrypts and decrypts the value of one entry with a key that belongs to that entry only. */
    public interface Wrapper {
        /** @return the text to store for this entry */
        String wrap(String key, String value, boolean requireAuthentication) throws Exception;

        /** @return the value; AuthenticationRequired when the device must authenticate the user first */
        String unwrap(String key, String envelope) throws Exception;

        /** Deletes the keys of this entry. */
        void forget(String key) throws Exception;
    }

    private final Entries entries;
    private final Wrapper wrapper;

    public VaultStoreCore(Entries entries, Wrapper wrapper) {
        this.entries = entries;
        this.wrapper = wrapper;
    }

    /**
     * Key names and key ids: A-Z a-z 0-9 . _ - only. A name is part of a preferences key and of a Keystore
     * alias; the same rule on iOS.
     */
    public static String checkName(String name, String what, int maxLength) throws Failure {
        if (name == null || name.isEmpty() || name.length() > maxLength) {
            throw new Failure(INVALID_INPUT, what + ": 1 to " + maxLength + " characters are required");
        }
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            boolean ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
                    || c == '.' || c == '_' || c == '-';
            if (!ok) {
                throw new Failure(INVALID_INPUT, what + ": only A-Z a-z 0-9 . _ - are accepted");
            }
        }
        return name;
    }

    private static Failure failed(String operation, Exception error) {
        return new Failure(OPERATION_FAILED, operation + ": failed", error);
    }

    public synchronized void setItem(String key, String value, boolean requireAuthentication) throws Failure {
        checkName(key, "key", MAX_KEY_LENGTH);
        if (value == null) {
            throw new Failure(INVALID_INPUT, "value: a string is required");
        }
        if (value.getBytes(StandardCharsets.UTF_8).length > MAX_VALUE_BYTES) {
            throw new Failure(INVALID_INPUT, "value: at most " + MAX_VALUE_BYTES + " bytes (UTF-8)");
        }
        try {
            // a new key for each write: the key of the value of before is not used again
            wrapper.forget(key);
            entries.put(ENTRY_PREFIX + key, wrapper.wrap(key, value, requireAuthentication));
        } catch (Failure failure) {
            throw failure;
        } catch (Exception error) {
            throw failed("setItem", error);
        }
    }

    /** The value, or null when there is no item with this key. */
    public synchronized String getItem(String key) throws Failure, AuthenticationRequired {
        checkName(key, "key", MAX_KEY_LENGTH);
        String envelope = entries.get(ENTRY_PREFIX + key);
        if (envelope == null) {
            return null;
        }
        try {
            return wrapper.unwrap(key, envelope);
        } catch (AuthenticationRequired | Failure known) {
            throw known;
        } catch (Exception error) {
            throw failed("getItem", error);
        }
    }

    public synchronized boolean removeItem(String key) throws Failure {
        checkName(key, "key", MAX_KEY_LENGTH);
        boolean existed = entries.get(ENTRY_PREFIX + key) != null;
        try {
            // the entry first: a key without an entry is harmless, an entry without its key cannot be read
            entries.remove(ENTRY_PREFIX + key);
            wrapper.forget(key);
        } catch (Exception error) {
            throw failed("removeItem", error);
        }
        return existed;
    }

    public synchronized boolean hasItem(String key) throws Failure {
        checkName(key, "key", MAX_KEY_LENGTH);
        return entries.get(ENTRY_PREFIX + key) != null;
    }

    /** The keys of all items, sorted. */
    public synchronized List<String> listKeys() {
        List<String> keys = new ArrayList<>();
        for (String name : entries.names()) {
            if (name.startsWith(ENTRY_PREFIX)) {
                keys.add(name.substring(ENTRY_PREFIX.length()));
            }
        }
        Collections.sort(keys);
        return keys;
    }

    /** Removes every item. Part of the wipe of the app. Goes on after a failure and reports the first one. */
    public synchronized void clear() throws Failure {
        Exception first = null;
        for (String key : listKeys()) {
            try {
                entries.remove(ENTRY_PREFIX + key);
                wrapper.forget(key);
            } catch (Exception error) {
                if (first == null) {
                    first = error;
                }
            }
        }
        if (first != null) {
            throw failed("clear", first);
        }
    }
}
