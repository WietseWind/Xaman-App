package libs.security.vault.store;

import android.os.Build;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.WritableMap;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import libs.security.crypto.CryptoPrimitives;

/**
 * The calls of the vault store and the hardware-bound keys that VaultManagerModule exports to JS
 * (docs/vault-store.md). VaultManagerModule makes one instance at the first call of such a method.
 *
 * Every call runs on one own thread (a Keystore operation can take seconds, and the thread of the native
 * modules is shared). A call that needs a device authentication shows the system prompt once and runs again.
 */
public final class VaultStoreBridge {
    private final ReactApplicationContext context;
    private final VaultStoreCore store;
    private final ThreadPoolExecutor executor;

    public VaultStoreBridge(ReactApplicationContext context) {
        this.context = context;
        this.store = VaultStoreAndroid.create(context);
        this.executor = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), runnable -> {
            Thread thread = new Thread(runnable, "xaman-vault-store");
            thread.setDaemon(true);
            return thread;
        });
        this.executor.allowCoreThreadTimeOut(true);
    }

    private interface Call {
        Object run() throws Exception;
    }

    /* Options ==================================================================== */

    private static boolean flag(ReadableMap options, String name, boolean fallback) throws VaultStoreCore.Failure {
        if (options == null || !options.hasKey(name) || options.isNull(name)) {
            return fallback;
        }
        if (options.getType(name) != ReadableType.Boolean) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, name + ": true or false");
        }
        return options.getBoolean(name);
    }

    private static String text(ReadableMap options, String name) throws VaultStoreCore.Failure {
        if (options == null || !options.hasKey(name) || options.isNull(name)) {
            return null;
        }
        if (options.getType(name) != ReadableType.String) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, name + ": a string is required");
        }
        return options.getString(name);
    }

    private static String choice(ReadableMap options, String name, String fallback, String... allowed) throws VaultStoreCore.Failure {
        String value = text(options, name);
        if (value == null && fallback != null) {
            return fallback;
        }
        for (String option : allowed) {
            if (option.equals(value)) {
                return option;
            }
        }
        throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, name + ": not a known value");
    }

    private static byte[] binary(String name, String value, boolean base64) throws VaultStoreCore.Failure {
        if (value == null) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, name + ": a string is required");
        }
        byte[] bytes = CryptoPrimitives.decodeBinary(value, base64);
        if (bytes == null) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, name + (base64 ? ": not base64" : ": not hex"));
        }
        if (bytes.length > CryptoPrimitives.MAX_DATA_BYTES) {
            throw new VaultStoreCore.Failure(VaultStoreCore.INVALID_INPUT, name + ": at most " + CryptoPrimitives.MAX_DATA_BYTES + " bytes");
        }
        return bytes;
    }

    /* Running a call ==================================================================== */

    // The error for JS: code = the stable value; userInfo = the native facts (docs/vault-store.md, "Errors").
    private static void reject(Promise promise, String operation, String code, String message,
                               String nativeClass, String nativeMessage, Integer systemCode) {
        WritableMap info = Arguments.createMap();
        info.putString("operation", operation);
        info.putString("platform", "android");
        if (nativeClass != null) {
            info.putString("exceptionClass", nativeClass);
        }
        if (nativeMessage != null) {
            info.putString("exceptionMessage", nativeMessage);
        }
        if (systemCode != null) {
            // the error value of the system prompt (androidx.biometric BiometricPrompt.ERROR_*)
            info.putInt("authenticationError", systemCode);
        }
        promise.reject(code, message, info);
    }

    @SuppressWarnings("unchecked")
    private static Object toJs(Object result) {
        if (result instanceof Map) {
            return Arguments.makeNativeMap((Map<String, Object>) result);
        }
        if (result instanceof List) {
            return Arguments.makeNativeArray((List<Object>) result);
        }
        return result;
    }

    private void run(String operation, ReadableMap options, Promise promise, Call call) {
        final String prompt;
        try {
            prompt = text(options, "prompt");
        } catch (VaultStoreCore.Failure failure) {
            reject(promise, operation, failure.code, failure.getMessage(), null, null, null);
            return;
        }
        executor.execute(() -> attempt(operation, prompt, promise, call, true));
    }

    private void attempt(String operation, String prompt, Promise promise, Call call, boolean mayAsk) {
        try {
            promise.resolve(toJs(call.run()));
        } catch (VaultStoreCore.AuthenticationRequired required) {
            if (!mayAsk) {
                reject(promise, operation, VaultStoreCore.AUTH_FAILED, operation + ": the key stays locked",
                        required.getCause() == null ? null : required.getCause().getClass().getName(), null, null);
                return;
            }
            DeviceAuthentication.authenticate(context, prompt, (code, systemCode, systemMessage) -> {
                if (code == null) {
                    executor.execute(() -> attempt(operation, prompt, promise, call, false));
                } else {
                    reject(promise, operation, code, operation + ": no device authentication", null,
                            CryptoPrimitives.scrub(systemMessage), systemCode);
                }
            });
        } catch (VaultStoreCore.Failure failure) {
            reject(promise, operation, failure.code, failure.getMessage(), failure.nativeClass, failure.nativeMessage, null);
        } catch (Throwable error) {
            Throwable cause = error.getCause() != null ? error.getCause() : error;
            reject(promise, operation, VaultStoreCore.OPERATION_FAILED, operation + ": failed",
                    cause.getClass().getName(), CryptoPrimitives.scrub(cause.getMessage()), null);
        }
    }

    /* Key-value store ==================================================================== */

    public void getInfo(Promise promise) {
        run("storeGetInfo", null, promise, () -> {
            Map<String, Object> info = new LinkedHashMap<>();
            info.put("version", 1);
            info.put("platform", "android");
            info.put("osVersion", Build.VERSION.RELEASE);
            info.put("osApiLevel", Build.VERSION.SDK_INT);
            info.put("maxKeyLength", VaultStoreCore.MAX_KEY_LENGTH);
            info.put("maxValueBytes", VaultStoreCore.MAX_VALUE_BYTES);
            info.put("maxKeyIdLength", VaultStoreCore.MAX_KEY_ID_LENGTH);
            // a screen lock is set: items and keys with requireAuthentication are possible
            info.put("authentication", VaultStoreAndroid.isDeviceSecure(context));
            info.put("authenticationValiditySeconds", VaultStoreAndroid.AUTH_VALIDITY_SECONDS);
            Map<String, Object> keys = new LinkedHashMap<>();
            keys.put("available", true);
            keys.put("hardware", HardwareKeys.hasStrongBox(context) ? "strongBox" : "trustedEnvironment");
            List<String> algorithms = new ArrayList<>();
            algorithms.add("p256");
            keys.put("algorithms", algorithms);
            List<String> purposes = new ArrayList<>();
            purposes.add("sign");
            if (HardwareKeys.hasKeyAgreement()) {
                purposes.add("keyAgreement");
            }
            keys.put("purposes", purposes);
            info.put("hardwareKeys", keys);
            return info;
        });
    }

    public void setItem(String key, String value, ReadableMap options, Promise promise) {
        run("storeSetItem", options, promise, () -> {
            store.setItem(key, value, flag(options, "requireAuthentication", false));
            return true;
        });
    }

    public void getItem(String key, ReadableMap options, Promise promise) {
        run("storeGetItem", options, promise, () -> store.getItem(key));
    }

    public void removeItem(String key, Promise promise) {
        run("storeRemoveItem", null, promise, () -> store.removeItem(key));
    }

    public void hasItem(String key, Promise promise) {
        run("storeHasItem", null, promise, () -> store.hasItem(key));
    }

    public void listKeys(Promise promise) {
        run("storeListKeys", null, promise, store::listKeys);
    }

    /* Hardware-bound keys ==================================================================== */

    public void createKey(String keyId, ReadableMap options, Promise promise) {
        run("hardwareKeyCreate", options, promise, () -> HardwareKeys.create(context, keyId,
                choice(options, "purpose", null, "sign", "keyAgreement"),
                flag(options, "requireAuthentication", false),
                flag(options, "strongBox", true)));
    }

    public void keyInfo(String keyId, Promise promise) {
        run("hardwareKeyGetInfo", null, promise, () -> HardwareKeys.info(keyId));
    }

    public void sign(String keyId, String data, ReadableMap options, Promise promise) {
        run("hardwareKeySign", options, promise, () -> {
            boolean base64 = "base64".equals(choice(options, "encoding", "hex", "hex", "base64"));
            String hash = choice(options, "hash", "sha256", "sha256", "none");
            String format = choice(options, "format", "raw", "raw", "der");
            byte[] signature = HardwareKeys.sign(keyId, binary("data", data, base64), hash, format);
            return CryptoPrimitives.encodeBinary(signature, base64);
        });
    }

    public void keyAgreement(String keyId, String publicKey, ReadableMap options, Promise promise) {
        run("hardwareKeyAgreement", options, promise, () -> {
            boolean base64 = "base64".equals(choice(options, "encoding", "hex", "hex", "base64"));
            return CryptoPrimitives.encodeBinary(HardwareKeys.agree(keyId, binary("publicKey", publicKey, base64)), base64);
        });
    }

    public void deleteKey(String keyId, Promise promise) {
        run("hardwareKeyDelete", null, promise, () -> HardwareKeys.delete(keyId));
    }

    public void listKeyIds(Promise promise) {
        run("hardwareKeyList", null, promise, HardwareKeys::list);
    }
}
