# Passkeys

The native part of [issue 585](https://github.com/WietseWind/Xaman-App/issues/585): the app can make a passkey for
`xaman.app` and sign a challenge with it, in the passkey provider of the phone or on a hardware security key. This
is the module only. No screen uses it yet, and no code of it runs until JS calls it.

| Part | Where |
| --- | --- |
| JS API, types, validation, error values | `src/common/libs/passkey.ts` |
| iOS module | `ios/Xaman/Libs/Security/Authentication/Passkey/` (AuthenticationServices) |
| Android module | `android/app/src/main/java/libs/security/authentication/Passkey/` (Credential Manager) |
| iOS entitlement | `webcredentials:xaman.app` in `ios/Xaman/Xaman.entitlements` |
| Check of results (a server's view) | `scripts/passkey-verify.js` |

## JS API

```ts
import { Passkey, PasskeyError, PasskeyErrors } from '@common/libs/passkey';

await Passkey.isSupported();           // boolean, never rejects
await Passkey.isPrfSupported();        // boolean, never rejects
await Passkey.isLargeBlobSupported();  // boolean, never rejects
const registration = await Passkey.create(creationOptions, { authenticators: 'platform' });
const assertion = await Passkey.get(requestOptions, { preferImmediatelyAvailableCredentials: true });
await Passkey.cancel();                // closes the open system sheet; that call rejects with CANCELLED
```

The options and the results are WebAuthn JSON (WebAuthn level 3): `create` takes
`PublicKeyCredentialCreationOptionsJSON` and gives `RegistrationResponseJSON`; `get` takes
`PublicKeyCredentialRequestOptionsJSON` and gives `AuthenticationResponseJSON`. Binary values are base64url
without padding. `bytesToBase64Url` and `base64UrlToBytes` convert.

The server makes the challenge and checks the result. The app only passes them on.

```ts
const creationOptions = {
    rp: { id: 'xaman.app', name: 'Xaman' },
    user: { id: '<base64url, 1 to 64 bytes>', name: 'shown in the sheet', displayName: '' },
    challenge: '<base64url, from the server>',
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    attestation: 'none',                                                    // optional
    excludeCredentials: [{ type: 'public-key', id: '<credential id>' }],   // optional
    extensions: { prf: {}, largeBlob: { support: 'preferred' } },          // optional, see below
};

const requestOptions = {
    rpId: 'xaman.app',
    challenge: '<base64url, from the server>',
    allowCredentials: [{ type: 'public-key', id: '<credential id>', transports: ['nfc', 'usb'] }],  // optional
    userVerification: 'required',
    extensions: { prf: { eval: { first: '<base64url salt>' } } },           // optional, see below
};
```

Rules the JS wrapper checks before it calls native (the same options then work on both platforms):

- `rp.id` / `rpId` is `xaman.app`. No other domain.
- `rp.name`, `user.id`, `user.name`, `user.displayName` (can be empty), `challenge` and `pubKeyCredParams` are there.
- A platform passkey needs ES256 (`-7`) in `pubKeyCredParams`: Apple passkeys have no other algorithm. A security
  key takes the algorithms of the list.
- The extensions are well formed (see PRF and largeBlob).

Always call through `Passkey`. It does the field checks for both platforms. The iOS module does them again; the
Android module only checks that the options are JSON and gives the rest to the provider.

### Which authenticator: the phone or a security key

The settings of `create` and `get` have `authenticators`. It is a JS value, so a flow can change it without a new
app binary.

| `authenticators` | Meaning |
| --- | --- |
| `'platform'` (the default) | A passkey in the passkey provider of the phone (iCloud Keychain, Google Password Manager, another provider the user chose). |
| `'security-key'` | A FIDO2 hardware security key (NFC, USB, Bluetooth). |
| `'any'` | Both in one sheet. |

- `create` without the setting: `'security-key'` when the options have
  `authenticatorSelection.authenticatorAttachment: 'cross-platform'`, else `'platform'`. With the setting, the
  setting wins.
- iOS reads the setting. Android reads `authenticatorSelection.authenticatorAttachment` of the request, so the
  wrapper writes the asked kind there (`'platform'`, `'cross-platform'`, or no value for `'any'`).
- `get` on Android has no such field: the sheet of the provider offers what the provider has. `authenticators` of
  `get` is for iOS.
- A security key request uses these fields, a platform request does not: `attestation`, `residentKey` (or
  `requireResidentKey`), the algorithms other than ES256, and `transports` of `excludeCredentials` /
  `allowCredentials` (`usb`, `nfc`, `ble`; none of these: all transports of the device).
- The result of a security key has `authenticatorAttachment: 'cross-platform'`.

### Error values

`create` and `get` reject with a `PasskeyError`. Its `code` is one of `PasskeyErrors`; its `message` has the native
detail (for logs, not for the user); its `native` has the raw values of the error the OS gave (see below).

| Value | Meaning |
| --- | --- |
| `CANCELLED` | The user closed the sheet, or `Passkey.cancel()` did. |
| `NO_CREDENTIAL` | `get`: there is no passkey for this request. |
| `NOT_SUPPORTED` | The OS version, the device or the app binary has no passkeys, or the request asks what the asked kind of authenticator cannot do (a platform passkey without ES256). |
| `NOT_CONFIGURED` | The device can have passkeys but is not set up (no screen lock, no passkey provider). |
| `DOMAIN_NOT_ASSOCIATED` | The OS found no association between this app and `xaman.app` (see "Server files"). |
| `DOMAIN_CHECK_PENDING` | iOS has not checked the association yet. Seen on the first request after an install or an update. Try again after a few seconds. |
| `INVALID_OPTIONS` | The options are not valid. No sheet was shown. |
| `CREDENTIAL_EXCLUDED` | `create`: a passkey of `excludeCredentials` is on this device. |
| `PRF_NOT_SUPPORTED` | The options ask for PRF and this OS version does not have it for the asked kind of authenticator. No sheet was shown. |
| `LARGE_BLOB_NOT_SUPPORTED` | The same for the largeBlob extension. |
| `IN_PROGRESS` | Another `create` or `get` is open. |
| `FAILED` | Anything else. |

How the native errors map:

| Value | iOS (`ASAuthorizationError`) | Android (Credential Manager exception type) |
| --- | --- | --- |
| `CANCELLED` | 1001 | `TYPE_USER_CANCELED`, WebAuthn `NotAllowedError`, `AbortError` |
| `NO_CREDENTIAL` | `get`: 1001 with a failure reason (a user who closes the sheet gives 1001 without one) | `TYPE_NO_CREDENTIAL` |
| `NOT_CONFIGURED` | 1010 (iOS 26) | `TYPE_NO_CREATE_OPTIONS`, provider configuration |
| `DOMAIN_NOT_ASSOCIATED` | 1004 with the text "not associated with domain" | WebAuthn `SecurityError`; `DataError` with the text "RP ID cannot be validated" |
| `DOMAIN_CHECK_PENDING` | 1004 with the text "Unable to verify webcredentials association" | not seen |
| `CREDENTIAL_EXCLUDED` | 1006 (iOS 18) | WebAuthn `InvalidStateError` |
| `NOT_SUPPORTED` | below iOS 16 | below Android 9, no provider, `NotSupportedError` |

The OS gives no own code for some of these, so the mapping reads more than the code:

- iOS reports "no passkey" as 1001, the code of a cancel. The system adds a failure reason ("No credentials
  available for login."), and that text comes in the language of the device: on a simulator in Dutch it is "Geen
  inloggegevens beschikbaar.". A user who closes the sheet, and `cancel()`, give 1001 without a failure reason
  (checked with a real tap on the close button). So the rule does not read the text: a `get` that ends with 1001
  and a failure reason is `NO_CREDENTIAL`.
- iOS reports "domain not associated" and "association not checked yet" as 1004, the code of any failure. Only the
  text tells them apart. On the simulator in Dutch both texts came in English (the app declares English only, and
  these are texts for developers), so the rule reads the English text. If Apple changes or translates them, the
  value becomes `FAILED` until a JS rule is added (next section).
- Google Play services reports a domain it cannot match with the app as a `SecurityError` or as a `DataError` with
  the text "RP ID cannot be validated" (seen on a Samsung with Android 12, Play services 26.45).

### The raw error, and how to correct a mapping with an over-the-air update

The native modules give the error value and also the raw values they made it from. The wrapper puts the raw values
on the error as `native`:

```ts
// iOS: the NSError of the system
{ platform: 'ios', domain: 'com.apple.AuthenticationServices.AuthorizationError', code: 1004,
  description: '…', failureReason: '…',                       // failureReason only when the system gives one
  underlying: { domain: '…', code: 0, description: '…', failureReason: '…' } }   // only when there is one

// Android: the Credential Manager exception
{ platform: 'android', type: 'android.credentials.GetCredentialException.TYPE_NO_CREDENTIAL', message: '…' }
```

`native` is not there for an error the module made itself (`INVALID_OPTIONS`, `IN_PROGRESS`, the checks before a
sheet).

`errorCodeFromNative(nativeCode, native)` in `passkey.ts` has the last word about the error value. Without a rule
that fits, the value of the native module stays. A rule there corrects it. So when the OS changes an error text or
adds a code, the mapping can change with an over-the-air update: add a rule that reads the raw values. The rules
above are in that function too (it gets the operation, `create` or `get`, as its third value).

On the native side the shape is: the promise is rejected with the error value as `code`, and the raw values as
`userInfo`.

### PRF (a key from a passkey)

`extensions.prf` asks the passkey for a 32-byte output that is the same for the same passkey and the same salt
(`eval.first`). It never leaves the device except in the result.

- `create` with `prf: {}`: the result has `clientExtensionResults.prf.enabled` (true: this passkey can do PRF).
- `get` with `prf: { eval: { first } }`: the result has `clientExtensionResults.prf.results.first`.
- `get` can give values per credential: `prf: { evalByCredential: { '<credential id>': { first } } }`, only for
  credentials of `allowCredentials`.

`isPrfSupported()`:

- iOS: true on iOS 18 and later (a platform passkey). A security key can do PRF from iOS 26.4. Below these, a
  request with `extensions.prf` ends with `PRF_NOT_SUPPORTED` before any sheet, so a flow that needs the key does
  not make a passkey without it. With `authenticators: 'any'` both kinds must be able to.
- Android: the passkey provider decides (for example Google Password Manager), not the Android version. True means
  "ask". The answer is in the result: no `prf` in `clientExtensionResults` means no PRF.

### largeBlob (data kept with the passkey)

`extensions.largeBlob` stores a small blob with the passkey. The blob syncs with the passkey.

- `create` with `largeBlob: { support: 'required' | 'preferred' }` (`{}` is `preferred`): the result has
  `clientExtensionResults.largeBlob.supported`.
- `get` with `largeBlob: { read: true }`: the result has `clientExtensionResults.largeBlob.blob` (base64url). No
  `blob`: the passkey has none.
- `get` with `largeBlob: { write: '<base64url>' }`: the result has `clientExtensionResults.largeBlob.written`.
  A write needs `allowCredentials` with exactly one credential. `read` and `write` do not go together.

`isLargeBlobSupported()`:

- iOS: true on iOS 17 and later, for a platform passkey. Below that, and for a security key on every iOS version
  (AuthenticationServices has no largeBlob for security keys), a request with `extensions.largeBlob` ends with
  `LARGE_BLOB_NOT_SUPPORTED` before any sheet.
- iOS, seen on the iOS 26.5 simulator with a real passkey: the system gave no largeBlob answer at all (not for
  `create` with `support: 'required'`, not for a write, not for a read), and the passkey was made. The result then
  has no `largeBlob`. So read the result: no `largeBlob` means "not done". Whether an iPhone with iCloud Keychain
  answers is not known yet.
- Android: the passkey provider decides. The module passes the extension on and the answer back, unchanged. True
  means "ask"; no `largeBlob` in `clientExtensionResults` means the provider did not do it. Google's developer pages
  for Credential Manager and passkeys do not say whether Google Password Manager does largeBlob (read
  2026-12-02), so this must be found with a real passkey.

## OS limits

| | iOS | Android |
| --- | --- | --- |
| `isSupported()` true | iOS 16 and later | Android 9 (API 28) and later, with the system Credential Manager (Android 14 and later) or Google Play services (Android 9 to 13) |
| `isSupported()` false | iOS 15 (the deployment target) | Android 8 (API 26, 27: `minSdkVersion` is 26), or no provider |
| Security key | iOS 16 and later (the same check) | by provider (see "What ran on a device") |
| PRF, platform passkey | iOS 18 and later | by provider |
| PRF, security key | iOS 26.4 and later | by provider |
| largeBlob, platform passkey | iOS 17 and later | by provider |
| largeBlob, security key | no | by provider |
| `excludeCredentials` | platform: iOS 17.4 and later, ignored below; security key: yes | yes |
| `transports` in the result of a security key | iOS 17.5 and later | by provider |
| `preferImmediatelyAvailableCredentials` | platform passkeys | yes |
| `cancel()` | yes | yes, but not from a JS timer (see below) |
| Algorithm | platform: ES256 (P-256); security key: the list of the request | the provider decides |

Other notes:

- An app binary from before this module has no `PasskeyModule` (a newer JS bundle over the air on an older store
  build): `isSupported()` is false and `create` / `get` reject with `NOT_SUPPORTED`. A settings value an app binary
  does not know counts as the default (`'platform'`).
- iOS: the passkey is saved in the user's passkey provider (iCloud Keychain, or another one the user chose in
  Settings). iOS gives no attestation for these: `attestationObject` has format `none`. `timeout` is not used.
- iOS security keys: the sheet is the system's, in another process. The app needs no extra Info.plist key and no
  extra entitlement for it: the module uses AuthenticationServices only, not CoreNFC. The Tangem card code is not
  changed and shares nothing with this module. iOS has one NFC reader at a time, so do not start a Tangem card
  session while a passkey sheet is open.
- iOS gives `clientDataJSON` with origin `https://xaman.app`. Android gives origin
  `android:apk-key-hash:<base64url SHA-256 of the signing certificate>`: the server must accept that origin for the
  certificate of the store app.
- One request at a time (`IN_PROGRESS`). A request the system never answers stays open until `cancel()` or until
  the app restarts.
- Android: only the callback methods of Credential Manager are used. Its Kotlin suspend methods need a newer
  `kotlinx-coroutines` than the 1.5.2 the app pins for the Tangem SDK.
- Android: `androidx.credentials` 1.3.0 and `credentials-play-services-auth` 1.3.0 have no native library (no
  16 KB page size question) and ask no permission.
- Android: while the system sheet is open the app's activity is paused, and React Native does not run JS timers.
  A `setTimeout` around `create` / `get` does not fire until the sheet is closed; call `cancel()` from an event.
- Android without a passkey provider that is set up (no Google account, no screen lock): the system still shows a
  sheet ("Create passkey on another device?"). The user closes it: `CANCELLED`.
- Dormant: nothing calls the module at start-up. iOS makes the module at the first JS call. Android makes every
  module of a package when React Native starts; the constructor of this one only keeps the context.

## Server files (not part of the app)

Without these two files `create` and `get` end with `DOMAIN_NOT_ASSOCIATED`. Both are live since 2026-12-02.

### iOS: `https://xaman.app/.well-known/apple-app-site-association`

The `webcredentials` part is what passkeys need. `applinks` is as it was.

```json
{
    "applinks": {
        "apps": [],
        "details": [{
            "appID": "LK5BBJNJZ6.com.xrpllabs.xumm",
            "paths": ["/detect/*", "/tx/*", "/pair/*", "/sign/*" ]
            }
         ]
    },
    "webcredentials": {
        "apps": ["LK5BBJNJZ6.com.xrpllabs.xumm"]
    }
}
```

- Serve it over HTTPS, status 200, no redirect, no sign-in. The same file is also at
  `https://xaman.app/apple-app-site-association`.
- iPhones do not read the file from `xaman.app`. They read Apple's copy:
  `https://app-site-association.cdn-apple.com/a/v1/xaman.app`. An iPhone reads it when the app is installed or
  updated, and now and then after that.
- Developer portal: no change. `webcredentials` is part of the Associated Domains capability, and the App ID has
  that capability for `applinks`. The provisioning profiles stay valid.

### Android: `https://xaman.app/.well-known/assetlinks.json`

The relation `delegate_permission/common.get_login_creds` is what passkeys need.

```json
[
  {
    "relation": [
      "delegate_permission/common.handle_all_urls",
      "delegate_permission/common.get_login_creds"
    ],
    "target": {
      "namespace": "android_app",
      "package_name": "com.xrpllabs.xumm",
      "sha256_cert_fingerprints": [
        "D1:62:97:A4:98:EC:8A:2B:88:F0:27:52:2F:C1:2F:4C:21:82:7B:C7:7A:F0:10:AD:3E:D7:A5:25:BC:EC:8A:1F",
        "87:C2:B2:19:0D:1C:83:E8:02:70:0F:C8:B1:7A:E7:E0:1E:FC:84:1C:B8:89:72:48:65:E4:86:01:70:86:FE:26"
      ]
    }
  }
]
```

- A fingerprint must be the one of the certificate that signed the installed app. Check an APK with
  `apksigner verify --print-certs <apk>`. The second fingerprint is the one of the release APKs that the store
  build puts on the network share (checked on build 581). The first one was in the file before; confirm in the Play
  Console (App integrity) that it is the certificate Google Play signs with.
- A build with another key (a debug build, an e2e test build) is not associated. Never add a debug key to the file.
- Serve it over HTTPS, status 200, `Content-Type: application/json`, no redirect.

## Tests

| Test | What it covers |
| --- | --- |
| `src/common/libs/__tests__/passkey.test.ts` | The JS wrapper with a mock of the native module: validation, which authenticator, extensions, error values, the raw error and the JS rules, results, no native look-up at import. With a software authenticator: the results can be verified by a server (P-256 signature, PRF passed through). |
| `ios/XamanTests/PasskeyTest.swift` | iOS: base64url, options, which requests a call makes, what each OS version can do (PRF, largeBlob), the security key request values, error mapping and raw error, responses, the requests that end before the sheet. |
| `android/app/src/test/.../PasskeyErrorsTest.java` | Android (JVM, `./gradlew :app:testDebugUnitTest`): the error value for every Credential Manager exception type and message. |
| `android/.../Passkey/__tests__/passkeyErrors.test.ts` | The same table in Jest (compiles and runs `PasskeyErrors.java`), and: Java and JS have the same error values. |

### What ran on a device

Release builds of this module, with calls made through a temporary test hook that is not in the repository.
The server files were live. The simulator build is associated with `xaman.app`; the Android test builds are
signed with a debug key, which is not in `assetlinks.json`.

Real passkey, iOS 26.5 simulator (enrolled Face ID, sheets driven by a script):

| Step | Result |
| --- | --- |
| `create` with `prf: {}` | A passkey for `xaman.app` in "Passwords"; `prf.enabled` true; origin `https://xaman.app` |
| `get` twice with the same PRF salt | Two assertions; `scripts/passkey-verify.js`: registration OK, both P-256 signatures valid with the sent challenges, the same PRF output; a wrong challenge fails |
| `create` with `excludeCredentials` of that passkey | `CREDENTIAL_EXCLUDED` (1006) |
| `get` for an unknown credential, immediately available only | `NO_CREDENTIAL` (1001 with a failure reason) |
| First request after an install | `DOMAIN_CHECK_PENDING`; the next one works |
| largeBlob (`support: 'required'`, write, read) | The passkey is made and used; no `largeBlob` in any result |

Other calls:

| Device | `create` | `get` |
| --- | --- | --- |
| iOS 26.5 simulator, English and Dutch | platform: sheet "Save a passkey?"; security key: sheet "Set Up Security Key"; `any`: one sheet; closed by a tap or by `cancel()`: `CANCELLED`. Another domain than `xaman.app` (native call): `DOMAIN_NOT_ASSOCIATED`. Security key with largeBlob: `LARGE_BLOB_NOT_SUPPORTED`, no sheet | sheet "Sign In"; closed: `CANCELLED` |
| Android 16 emulator (API 36, system Credential Manager, no account) | platform: `NOT_CONFIGURED` ("No create options available"); security key and `any`: system sheet "Create passkey on another device?", Back: `CANCELLED` | no passkey: `NO_CREDENTIAL`; else sheet "Sign in another way", Back: `CANCELLED` |
| Android 13 emulator (API 33, Google Play services 23.18) | every kind: `DOMAIN_NOT_ASSOCIATED` (`SecurityError`, before any sheet) | `NO_CREDENTIAL` |
| Samsung SM-M215F (Android 12, Google Play services 26.45, Google account), before the server files were live | `DOMAIN_NOT_ASSOCIATED` (`DataError` "RP ID cannot be validated") | no passkey: `NO_CREDENTIAL`; sheet closed: `CANCELLED` |

Not run on a device: a real passkey on a phone (iPhone, Android); a real security key; a largeBlob that the
provider stores; PRF of a security key; `cancel()` on Android with a sheet open; iOS 15 to 18 and Android 8 (no
simulator or emulator image for them on the build Mac); what Google Password Manager does for a security key request
and for largeBlob.

### A check with real phones

A unit test cannot make a real passkey. Do this once per platform, with a build that has this module and is signed
with a certificate of the server files, on a phone with a screen lock and a passkey provider (iCloud Keychain;
Google Password Manager).

1. Confirm the server files: both URLs above give the JSON above, and for iOS Apple's copy has `webcredentials`.
   Install or update the app after that.
2. `Passkey.isSupported()` is true. `Passkey.isPrfSupported()` is true on iOS 18 and later and on Android.
   `Passkey.isLargeBlobSupported()` is true on iOS 17 and later and on Android.
3. `Passkey.create(...)` with a new random 32-byte challenge, `extensions: { prf: {}, largeBlob: {} }`. Expect the
   system sheet, then a result. Save the result as `create.json`. Expect `clientExtensionResults.prf.enabled` true;
   note `clientExtensionResults.largeBlob.supported`.
4. `Passkey.get(...)` with a new challenge, `allowCredentials` with the id of step 3, and
   `extensions: { prf: { eval: { first: '<a fixed base64url salt>' } } }`. Save the result as `get1.json`.
5. Do step 4 again with a new challenge and the same salt. Save as `get2.json`.
6. Check the three results:

   ```bash
   node scripts/passkey-verify.js --registration create.json --assertion get1.json --assertion get2.json
   ```

   Expect `registration OK`, two lines `assertion OK ... P-256 signature valid`, and `PRF OK: 2 assertions gave the
   same output`. The origin in the output is `https://xaman.app` on iOS and `android:apk-key-hash:...` on Android.
7. largeBlob, when step 3 gave `supported: true`: `get` with `allowCredentials` of that one id and
   `largeBlob: { write: '<base64url of some bytes>' }` (expect `written: true`), then `get` with
   `largeBlob: { read: true }` (expect `blob` with the same bytes).
8. Error values: close the sheet (`CANCELLED`); `Passkey.cancel()` while the sheet is open (`CANCELLED`); `get` with
   `allowCredentials` of an unknown id and `preferImmediatelyAvailableCredentials: true` (`NO_CREDENTIAL`); `create`
   with `excludeCredentials` of the id of step 3 (`CREDENTIAL_EXCLUDED`, iOS 18 and later, Android).
9. Older OS: on an iOS 15 device or simulator `isSupported()` is false and `create` rejects with `NOT_SUPPORTED`;
   on iOS 16 or 17 a request with `extensions.prf` rejects with `PRF_NOT_SUPPORTED`; on iOS 16 a request with
   `extensions.largeBlob` rejects with `LARGE_BLOB_NOT_SUPPORTED`.
10. Delete the test passkey in the phone's password settings.

### A check with a real security key

With a FIDO2 key that has NFC or USB-C (and a PIN set on the key for `userVerification: 'required'`):

1. `Passkey.create(options, { authenticators: 'security-key' })`. Expect the system sheet that asks for the key;
   hold the key to the phone or plug it in. Save the result. Expect `authenticatorAttachment: 'cross-platform'`
   and, on iOS 17.5 and later, `response.transports` with `nfc` or `usb`.
2. `Passkey.get(options, { authenticators: 'security-key' })` with `allowCredentials` of that id. Save the result
   and check both with `scripts/passkey-verify.js` (the public key is in the attestation object as for a passkey;
   the script takes ES256 keys).
3. `Passkey.create(options, { authenticators: 'any' })`: expect one sheet that offers the phone and the security key.
4. iOS: start a Tangem card flow after the passkey sheet is closed, and the other way round: both work as before.
5. Android: note what the sheet offers for `'security-key'` (`authenticatorAttachment: 'cross-platform'`) and for
   `get`; it depends on the provider and the Android version.
