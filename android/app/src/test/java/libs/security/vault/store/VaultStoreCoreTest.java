package libs.security.vault.store;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import libs.security.crypto.CryptoPrimitives;

/**
 * JVM tests (no device): ./gradlew :app:testDebugUnitTest --tests 'libs.security.vault.store.*'
 *
 * The rules of the secure key-value store (docs/vault-store.md) with a preferences file and a Keystore that
 * are only in memory. The real preferences file, the Android Keystore keys, the hardware-bound keys and the
 * system authentication need a device: they are checked through the native module in a Release build.
 * The same rules are checked on iOS in ios/XamanTests/VaultStoreTest.swift.
 */
public class VaultStoreCoreTest {
    /** The preferences file of the store, in memory. */
    private static final class MemoryEntries implements VaultStoreCore.Entries {
        final Map<String, String> map = new HashMap<>();
        boolean failWrites;

        @Override
        public String get(String name) {
            return map.get(name);
        }

        @Override
        public void put(String name, String value) {
            if (failWrites) {
                throw new IllegalStateException("Unable to persist the vault store");
            }
            map.put(name, value);
        }

        @Override
        public void remove(String name) {
            if (failWrites) {
                throw new IllegalStateException("Unable to persist the vault store");
            }
            map.remove(name);
        }

        @Override
        public Set<String> names() {
            return new HashSet<>(map.keySet());
        }
    }

    /** One key for each entry, as the Keystore wrapper has: an entry opens only with the key of its name. */
    private static final class MemoryWrapper implements VaultStoreCore.Wrapper {
        final Map<String, Integer> keys = new HashMap<>();
        final Set<String> locked = new HashSet<>();
        final List<String> calls = new ArrayList<>();
        int nextKey = 1;

        @Override
        public String wrap(String key, String value, boolean requireAuthentication) {
            calls.add("wrap " + key);
            int id = nextKey++;
            keys.put(key, id);
            if (requireAuthentication) {
                locked.add(key);
            } else {
                locked.remove(key);
            }
            return (requireAuthentication ? "a1" : "s1") + ":" + id + ":" + key + ":" + value;
        }

        @Override
        public String unwrap(String key, String envelope) throws Exception {
            calls.add("unwrap " + key);
            String[] parts = envelope.split(":", 4);
            Integer id = keys.get(key);
            if (id == null || !String.valueOf(id).equals(parts[1])) {
                throw new IllegalStateException("The key of the entry does not exist");
            }
            if (!key.equals(parts[2])) {
                throw new IllegalStateException("The entry does not belong to this key");
            }
            if (locked.contains(key)) {
                throw new VaultStoreCore.AuthenticationRequired(new SecurityException("User not authenticated"));
            }
            return parts[3];
        }

        @Override
        public void forget(String key) {
            calls.add("forget " + key);
            keys.remove(key);
            locked.remove(key);
        }
    }

    private MemoryEntries entries;
    private MemoryWrapper wrapper;
    private VaultStoreCore store;

    @Before
    public void setUp() {
        entries = new MemoryEntries();
        wrapper = new MemoryWrapper();
        store = new VaultStoreCore(entries, wrapper);
    }

    private interface Call {
        Object run() throws Exception;
    }

    private static String failure(Call call) {
        try {
            Object result = call.run();
            fail("no failure, result: " + result);
            return null;
        } catch (VaultStoreCore.Failure failure) {
            return failure.code;
        } catch (Exception other) {
            return other.getClass().getSimpleName();
        }
    }

    private static String repeat(String text, int count) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < count; i++) {
            out.append(text);
        }
        return out.toString();
    }

    @Test
    public void setGetRemoveList() throws Exception {
        assertEquals(Collections.emptyList(), store.listKeys());
        assertNull(store.getItem("first"));
        assertFalse(store.hasItem("first"));

        store.setItem("first", "value one", false);
        store.setItem("b.second_item-2", "", false);
        store.setItem("Another", "{\"json\":true,\"text\":\"ünï©ode\"}", false);

        assertEquals("value one", store.getItem("first"));
        assertEquals("", store.getItem("b.second_item-2"));
        assertEquals("{\"json\":true,\"text\":\"ünï©ode\"}", store.getItem("Another"));
        assertTrue(store.hasItem("first"));
        // key names keep their case
        assertNull(store.getItem("FIRST"));
        assertEquals(Arrays.asList("Another", "b.second_item-2", "first"), store.listKeys());

        // a new value replaces the old one, with a new key
        store.setItem("first", "value two", false);
        assertEquals("value two", store.getItem("first"));
        assertEquals(3, store.listKeys().size());

        assertTrue(store.removeItem("first"));
        assertFalse(store.removeItem("first"));
        assertNull(store.getItem("first"));
        assertFalse(store.hasItem("first"));
        assertFalse(wrapper.keys.containsKey("first"));
        assertEquals(Arrays.asList("Another", "b.second_item-2"), store.listKeys());
    }

    @Test
    public void limits() throws Exception {
        for (String bad : new String[]{"", " ", "a b", "a/b", "a:b", "ä", "a\n", "a%", repeat("k", 129), null}) {
            assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> {
                store.setItem(bad, "v", false);
                return null;
            }));
            assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> store.getItem(bad)));
            assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> store.removeItem(bad)));
            assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> store.hasItem(bad)));
        }
        assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> {
            store.setItem("k", null, false);
            return null;
        }));
        String longest = repeat("k", 128);
        store.setItem(longest, "v", false);
        assertEquals("v", store.getItem(longest));

        // value size: 8192 bytes of UTF-8
        String full = repeat("x", 8192);
        store.setItem("size", full, false);
        assertEquals(full, store.getItem("size"));
        assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> {
            store.setItem("size", full + "x", false);
            return null;
        }));
        // "é" is 2 bytes: 4096 of them fit, 4097 do not
        store.setItem("size", repeat("é", 4096), false);
        assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> {
            store.setItem("size", repeat("é", 4097), false);
            return null;
        }));
        // a refused write leaves the stored value and its key
        assertEquals(repeat("é", 4096), store.getItem("size"));
        // nothing reached the storage for a refused name
        assertEquals(2, entries.map.size());
    }

    /** The same name rule for key ids of the hardware-bound keys (at most 64 characters). */
    @Test
    public void names() throws Exception {
        assertEquals("a.B_c-9", VaultStoreCore.checkName("a.B_c-9", "keyId", VaultStoreCore.MAX_KEY_ID_LENGTH));
        assertEquals(repeat("k", 64), VaultStoreCore.checkName(repeat("k", 64), "keyId", VaultStoreCore.MAX_KEY_ID_LENGTH));
        assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> VaultStoreCore.checkName(repeat("k", 65), "keyId", VaultStoreCore.MAX_KEY_ID_LENGTH)));
        assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> VaultStoreCore.checkName("bad id", "keyId", VaultStoreCore.MAX_KEY_ID_LENGTH)));
        assertEquals(128, VaultStoreCore.MAX_KEY_LENGTH);
        assertEquals(8192, VaultStoreCore.MAX_VALUE_BYTES);
        assertEquals(64, VaultStoreCore.MAX_KEY_ID_LENGTH);
    }

    /**
     * Own namespace: every entry has the prefix "item." in the own file, and the store sees no other entry
     * of that file. (The vault entries are in another preferences file, which the store never opens.)
     */
    @Test
    public void namespace() throws Exception {
        store.setItem("mine", "value", false);
        assertEquals(Collections.singleton("item.mine"), entries.map.keySet());

        // entries that are not of the store, with names as the vault uses them
        entries.map.put("xumm-realm-key:u", "x");
        entries.map.put("xumm-realm-key:p", "x");
        entries.map.put("VAULT:u", "x");
        entries.map.put("other", "x");
        assertEquals(Collections.singletonList("mine"), store.listKeys());
        assertNull(store.getItem("other"));
        assertFalse(store.hasItem("other"));
        assertFalse(store.removeItem("other"));
        assertFalse(store.hasItem("VAULT"));
        // a name with ":" (the form of a vault entry) is refused before the storage is read
        assertEquals(VaultStoreCore.INVALID_INPUT, failure(() -> store.getItem("xumm-realm-key:u")));

        store.clear();
        assertEquals(Collections.emptyList(), store.listKeys());
        assertEquals(new HashSet<>(Arrays.asList("xumm-realm-key:u", "xumm-realm-key:p", "VAULT:u", "other")), entries.map.keySet());

        // the Keystore aliases of the store have their own prefixes
        assertTrue(VaultStoreAndroid.ITEM_ALIAS_PREFIX.startsWith("app.xaman.vaultstore."));
        assertTrue(VaultStoreAndroid.AUTH_ALIAS_PREFIX.startsWith("app.xaman.vaultstore."));
        assertTrue(VaultStoreAndroid.KEY_ALIAS_PREFIX.startsWith("app.xaman.vaultstore."));
        assertFalse(VaultStoreAndroid.PREFERENCES.equals(libs.security.vault.storage.PrefsStorage.KEYCHAIN_DATA));
    }

    /** An entry that was copied to another name does not open: the value is bound to the key name. */
    @Test
    public void entryIsBoundToItsName() throws Exception {
        store.setItem("one", "secret of one", false);
        store.setItem("two", "secret of two", false);
        entries.map.put("item.two", entries.map.get("item.one"));
        assertEquals(VaultStoreCore.OPERATION_FAILED, failure(() -> store.getItem("two")));
        assertEquals("secret of one", store.getItem("one"));
    }

    @Test
    public void authentication() throws Exception {
        store.setItem("locked", "secret", true);
        store.setItem("open", "plain", false);
        // listed and found without authentication
        assertTrue(store.hasItem("locked"));
        assertEquals(Arrays.asList("locked", "open"), store.listKeys());
        // the read asks for authentication: the module shows the prompt and reads again
        assertEquals("AuthenticationRequired", failure(() -> store.getItem("locked")));
        assertEquals("plain", store.getItem("open"));
        wrapper.locked.remove("locked");
        assertEquals("secret", store.getItem("locked"));

        // a new value without the option replaces the item and its key
        store.setItem("locked", "now open", false);
        assertEquals("now open", store.getItem("locked"));
        assertTrue(store.removeItem("locked"));
        assertFalse(wrapper.keys.containsKey("locked"));
    }

    @Test
    public void failures() throws Exception {
        store.setItem("kept", "value", false);
        entries.failWrites = true;
        // a write that the storage refuses is a failure, with the class of the native error and no value
        try {
            store.setItem("new", "0123456789abcdef0123456789abcdef secret", false);
            fail("no failure");
        } catch (VaultStoreCore.Failure failure) {
            assertEquals(VaultStoreCore.OPERATION_FAILED, failure.code);
            assertEquals("java.lang.IllegalStateException", failure.nativeClass);
            assertFalse(failure.getMessage().contains("secret"));
            assertFalse(String.valueOf(failure.nativeMessage).contains("secret"));
        }
        assertEquals(VaultStoreCore.OPERATION_FAILED, failure(() -> store.removeItem("kept")));
        assertEquals(VaultStoreCore.OPERATION_FAILED, failure(() -> {
            store.clear();
            return null;
        }));
        entries.failWrites = false;
        assertEquals("value", store.getItem("kept"));
        assertNull(store.getItem("new"));

        // an entry whose key is gone (the Keystore lost it) is a failure, not a value
        wrapper.keys.remove("kept");
        assertEquals(VaultStoreCore.OPERATION_FAILED, failure(() -> store.getItem("kept")));
        assertTrue(store.hasItem("kept"));
        assertTrue(store.removeItem("kept"));
    }

    /** The wipe: every entry and every key of the store. */
    @Test
    public void clear() throws Exception {
        store.setItem("one", "1", false);
        store.setItem("two", "2", true);
        store.setItem("three", "3", false);
        store.clear();
        assertEquals(Collections.emptyList(), store.listKeys());
        assertTrue(entries.map.isEmpty());
        assertTrue(wrapper.keys.isEmpty());
        assertNull(store.getItem("one"));
        // and the store works after it
        store.setItem("one", "again", false);
        assertEquals("again", store.getItem("one"));
    }

    /** The helpers of the crypto core that the store uses for the hardware-bound keys. */
    @Test
    public void binaryHelpers() {
        assertEquals("000aff", CryptoPrimitives.encodeBinary(new byte[]{0, 10, (byte) 0xff}, false));
        assertEquals("AAr/", CryptoPrimitives.encodeBinary(new byte[]{0, 10, (byte) 0xff}, true));
        assertEquals(3, CryptoPrimitives.decodeBinary("000AFF", false).length);
        assertEquals(3, CryptoPrimitives.decodeBinary("AAr/", true).length);
        assertEquals(0, CryptoPrimitives.decodeBinary("", false).length);
        assertNull(CryptoPrimitives.decodeBinary("0", false));
        assertNull(CryptoPrimitives.decodeBinary("zz", false));
        assertNull(CryptoPrimitives.decodeBinary("AAr", true));
        assertNull(CryptoPrimitives.decodeBinary(null, false));

        // ECDSA signature forms
        byte[] raw = new byte[64];
        raw[31] = 1;
        raw[32] = (byte) 0x80;
        byte[] der = CryptoPrimitives.convertEcdsaSignature(raw, "raw", "der");
        assertEquals("3026020101022100" + "80" + repeat("00", 31), CryptoPrimitives.encodeBinary(der, false));
        assertEquals(CryptoPrimitives.encodeBinary(raw, false), CryptoPrimitives.encodeBinary(CryptoPrimitives.convertEcdsaSignature(der, "der", "raw"), false));
        assertNull(CryptoPrimitives.convertEcdsaSignature(new byte[63], "raw", "der"));
        assertNull(CryptoPrimitives.convertEcdsaSignature(new byte[]{0x30, 0x00}, "der", "raw"));

        // P-256 public keys: the 65-byte uncompressed point of the curve (RFC 6979 A.2.5)
        String point = "0460fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb67903fe1008b8bc99a41ae9e95628bc64f2f1b20c2d7e9f5177a3c294d4462299";
        assertTrue(CryptoPrimitives.isP256PublicKey(CryptoPrimitives.decodeBinary(point, false)));
        assertFalse(CryptoPrimitives.isP256PublicKey(CryptoPrimitives.decodeBinary(point.substring(0, 128) + "00", false)));
        assertFalse(CryptoPrimitives.isP256PublicKey(CryptoPrimitives.decodeBinary("02" + point.substring(2, 66), false)));
        assertFalse(CryptoPrimitives.isP256PublicKey(new byte[0]));
        assertFalse(CryptoPrimitives.isP256PublicKey(null));
    }

    /** The stable values for the results of the system authentication prompt. */
    @Test
    public void authenticationErrorValues() {
        assertEquals(VaultStoreCore.AUTH_CANCELLED, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_USER_CANCELED));
        assertEquals(VaultStoreCore.AUTH_CANCELLED, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_NEGATIVE_BUTTON));
        assertEquals(VaultStoreCore.AUTH_CANCELLED, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_CANCELED));
        assertEquals(VaultStoreCore.AUTH_NOT_AVAILABLE, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL));
        assertEquals(VaultStoreCore.AUTH_NOT_AVAILABLE, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_NO_BIOMETRICS));
        assertEquals(VaultStoreCore.AUTH_NOT_AVAILABLE, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_HW_NOT_PRESENT));
        assertEquals(VaultStoreCore.AUTH_FAILED, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_LOCKOUT));
        assertEquals(VaultStoreCore.AUTH_FAILED, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_LOCKOUT_PERMANENT));
        assertEquals(VaultStoreCore.AUTH_FAILED, DeviceAuthentication.codeFor(androidx.biometric.BiometricPrompt.ERROR_TIMEOUT));
    }
}
