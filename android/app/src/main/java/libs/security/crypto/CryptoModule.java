package libs.security.crypto;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import android.os.Build;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.module.annotations.ReactModule;


@ReactModule(name = CryptoModule.NAME)
public class CryptoModule extends ReactContextBaseJavaModule {
    public CryptoModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    static final String NAME = "CryptoModule";

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    @ReactMethod
    public void hmac256(String input, String key, Promise promise) {
        try {
            byte[] data = Crypto.HMAC256(
                    input.getBytes(StandardCharsets.UTF_8),
                    Crypto.HexToBytes(key)
            );
            promise.resolve(Crypto.BytesToHex(data));
        } catch (Exception e) {
            promise.reject("-1", e.getMessage());
        }
    }

    @ReactMethod
    public void sha1(String input, Promise promise) {
        try {
            byte[] data = Crypto.SHA1Hash(
                    input.getBytes(StandardCharsets.UTF_8)
            );
            promise.resolve(Crypto.BytesToHex(data));
        } catch (Exception e) {
            promise.reject("-1", e.getMessage());
        }
    }

    @ReactMethod
    public void sha256(String input, Promise promise) {
        try {
            byte[] data = Crypto.SHA256Hash(
                    input.getBytes(StandardCharsets.UTF_8)
            );
            promise.resolve(Crypto.BytesToHex(data));
        } catch (Exception e) {
            promise.reject("-1", e.getMessage());
        }
    }


    @ReactMethod
    public void sha512(String input, Promise promise) {
        try {
            byte[] data = Crypto.SHA512Hash(
                    input.getBytes(StandardCharsets.UTF_8)
            );
            promise.resolve(Crypto.BytesToHex(data));
        } catch (Exception e) {
            promise.reject("-1", e.getMessage());
        }
    }

    @ReactMethod
    public void randomKey(Integer length, Promise promise) {
        try {
            byte[] randomBytes = Crypto.RandomBytes(length);
            promise.resolve(Crypto.BytesToHex(randomBytes));
        } catch (Exception e) {
            promise.reject("-1", e.getMessage());
        }
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    public String randomKeySync(Integer length) {
        byte[] randomBytes = Crypto.RandomBytes(length);
        return Crypto.BytesToHex(randomBytes);
    }

    /* Crypto primitives (docs/crypto-module.md) ================================================= */
    // Nothing below runs until JS calls one of these methods. The work is in CryptoPrimitives (pure Java).

    // One thread for the key derivation functions: they can take seconds, and the thread of the native
    // modules is shared by all modules. Made at the first call, ends after 30 seconds without work.
    private static ThreadPoolExecutor heavyExecutor;

    private static synchronized ThreadPoolExecutor heavyExecutor() {
        if (heavyExecutor == null) {
            heavyExecutor = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, new LinkedBlockingQueue<>(),
                    runnable -> {
                        Thread thread = new Thread(runnable, "xaman-crypto-kdf");
                        thread.setDaemon(true);
                        return thread;
                    });
            heavyExecutor.allowCoreThreadTimeOut(true);
        }
        return heavyExecutor;
    }

    private void primitive(String operation, ReadableMap params, Promise promise) {
        final HashMap<String, Object> values = params == null ? null : params.toHashMap();
        Runnable work = () -> {
            try {
                Object result = CryptoPrimitives.perform(operation, values);
                promise.resolve(result instanceof Map ? Arguments.makeNativeMap(asMap(result)) : result);
            } catch (CryptoPrimitives.Failure failure) {
                rejectPrimitive(promise, operation, failure.code, failure.getMessage(), failure.nativeClass, failure.nativeMessage);
            } catch (Throwable error) {
                rejectPrimitive(promise, operation, CryptoPrimitives.OPERATION_FAILED, operation + ": failed",
                        error.getClass().getName(), CryptoPrimitives.scrub(error.getMessage()));
            }
        };
        if (CryptoPrimitives.isHeavy(operation)) {
            heavyExecutor().execute(work);
        } else {
            work.run();
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object value) {
        return (Map<String, Object>) value;
    }

    // The error for JS: code = the stable value; userInfo = the native facts, so that JS can map them
    // (docs/crypto-module.md, "Errors"). No Throwable goes to JS: only its class name and scrubbed text.
    private static void rejectPrimitive(Promise promise, String operation, String code, String message,
                                        String nativeClass, String nativeMessage) {
        WritableMap info = Arguments.createMap();
        info.putString("operation", operation);
        info.putString("platform", "android");
        if (nativeClass != null) {
            info.putString("exceptionClass", nativeClass);
        }
        if (nativeMessage != null) {
            info.putString("exceptionMessage", nativeMessage);
        }
        promise.reject(code, message, info);
    }

    @ReactMethod
    public void getCapabilities(Promise promise) {
        try {
            promise.resolve(Arguments.makeNativeMap(CryptoPrimitives.capabilities(Build.VERSION.SDK_INT, Build.VERSION.RELEASE)));
        } catch (Throwable error) {
            rejectPrimitive(promise, "getCapabilities", CryptoPrimitives.OPERATION_FAILED, "getCapabilities: failed",
                    error.getClass().getName(), CryptoPrimitives.scrub(error.getMessage()));
        }
    }

    @ReactMethod
    public void digest(ReadableMap params, Promise promise) {
        primitive("digest", params, promise);
    }

    @ReactMethod
    public void hmac(ReadableMap params, Promise promise) {
        primitive("hmac", params, promise);
    }

    @ReactMethod
    public void aesEncrypt(ReadableMap params, Promise promise) {
        primitive("aesEncrypt", params, promise);
    }

    @ReactMethod
    public void aesDecrypt(ReadableMap params, Promise promise) {
        primitive("aesDecrypt", params, promise);
    }

    @ReactMethod
    public void pbkdf2(ReadableMap params, Promise promise) {
        primitive("pbkdf2", params, promise);
    }

    @ReactMethod
    public void hkdf(ReadableMap params, Promise promise) {
        primitive("hkdf", params, promise);
    }

    @ReactMethod
    public void scrypt(ReadableMap params, Promise promise) {
        primitive("scrypt", params, promise);
    }

    @ReactMethod
    public void argon2id(ReadableMap params, Promise promise) {
        primitive("argon2id", params, promise);
    }

    @ReactMethod
    public void generateKeyPair(ReadableMap params, Promise promise) {
        primitive("generateKeyPair", params, promise);
    }

    @ReactMethod
    public void getPublicKey(ReadableMap params, Promise promise) {
        primitive("getPublicKey", params, promise);
    }

    @ReactMethod
    public void sign(ReadableMap params, Promise promise) {
        primitive("sign", params, promise);
    }

    @ReactMethod
    public void verify(ReadableMap params, Promise promise) {
        primitive("verify", params, promise);
    }

    @ReactMethod
    public void keyAgreement(ReadableMap params, Promise promise) {
        primitive("keyAgreement", params, promise);
    }

    @ReactMethod
    public void kemEncapsulate(ReadableMap params, Promise promise) {
        primitive("kemEncapsulate", params, promise);
    }

    @ReactMethod
    public void kemDecapsulate(ReadableMap params, Promise promise) {
        primitive("kemDecapsulate", params, promise);
    }
}
