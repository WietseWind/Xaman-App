package libs.security.authentication.Passkey;

/** Prints the error value for every Credential Manager exception type (passkeyErrors.test.ts reads the lines). */
public final class PasskeyErrorsProbe {
    private static final String CREATE_DOM = "androidx.credentials.TYPE_CREATE_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/";
    private static final String GET_DOM = "androidx.credentials.TYPE_GET_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/";

    private static void print(String type) {
        System.out.println(type + " -> " + PasskeyErrors.fromType(type));
    }

    public static void main(String[] args) {
        print(null);
        print("");
        print("android.credentials.CreateCredentialException.TYPE_USER_CANCELED");
        print("android.credentials.CreateCredentialException.TYPE_INTERRUPTED");
        print("android.credentials.CreateCredentialException.TYPE_NO_CREATE_OPTIONS");
        print("android.credentials.CreateCredentialException.TYPE_UNKNOWN");
        print("androidx.credentials.TYPE_CREATE_CREDENTIAL_PROVIDER_CONFIGURATION_EXCEPTION");
        print("androidx.credentials.TYPE_CREATE_CREDENTIAL_UNSUPPORTED_EXCEPTION");
        print("android.credentials.GetCredentialException.TYPE_USER_CANCELED");
        print("android.credentials.GetCredentialException.TYPE_INTERRUPTED");
        print("android.credentials.GetCredentialException.TYPE_NO_CREDENTIAL");
        print("android.credentials.GetCredentialException.TYPE_UNKNOWN");
        print("androidx.credentials.TYPE_GET_CREDENTIAL_PROVIDER_CONFIGURATION_EXCEPTION");
        print("androidx.credentials.TYPE_GET_CREDENTIAL_UNSUPPORTED_EXCEPTION");
        for (String dom : new String[]{CREATE_DOM, GET_DOM}) {
            print(dom + "androidx.credentials.TYPE_SECURITY_ERROR");
            print(dom + "androidx.credentials.TYPE_NOT_ALLOWED_ERROR");
            print(dom + "androidx.credentials.TYPE_ABORT_ERROR");
            print(dom + "androidx.credentials.TYPE_INVALID_STATE_ERROR");
            print(dom + "androidx.credentials.TYPE_NOT_SUPPORTED_ERROR");
            print(dom + "androidx.credentials.TYPE_DATA_ERROR");
            print(dom + "androidx.credentials.TYPE_ENCODING_ERROR");
            print(dom + "androidx.credentials.TYPE_SYNTAX_ERROR");
            print(dom + "androidx.credentials.TYPE_CONSTRAINT_ERROR");
            print(dom + "androidx.credentials.TYPE_TIMEOUT_ERROR");
            print(dom + "androidx.credentials.TYPE_NETWORK_ERROR");
            print(dom + "androidx.credentials.TYPE_UNKNOWN_ERROR");
        }
        // a type that only looks like a known one
        print("TYPE_USER_CANCELED");
        print("android.credentials.GetCredentialException.TYPE_USER_CANCELED_NOT");
    }
}
