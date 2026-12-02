# Passkeys

The native part of [issue 585](https://github.com/WietseWind/Xaman-App/issues/585): the app can make a passkey for
`xaman.app` and sign a challenge with it. This is the module only. No screen uses it yet, and no code of it runs
until JS calls it.

| Part | Where |
| --- | --- |
| JS API, types, validation | `src/common/libs/passkey.ts` |
| iOS module | `ios/Xaman/Libs/Security/Authentication/Passkey/` (AuthenticationServices) |
| Android module | `android/app/src/main/java/libs/security/authentication/Passkey/` (Credential Manager) |
| iOS entitlement | `webcredentials:xaman.app` in `ios/Xaman/Xaman.entitlements` |
| Check of results (a server's view) | `scripts/passkey-verify.js` |

## JS API

```ts
import { Passkey, PasskeyError, PasskeyErrors } from '@common/libs/passkey';

await Passkey.isSupported();     // boolean, never rejects
await Passkey.isPrfSupported();  // boolean, never rejects
const registration = await Passkey.create(creationOptions);
const assertion = await Passkey.get(requestOptions, { preferImmediatelyAvailableCredentials: true });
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
    excludeCredentials: [{ type: 'public-key', id: '<credential id>' }],   // optional
    extensions: { prf: {} },                                                // optional, see PRF
};

const requestOptions = {
    rpId: 'xaman.app',
    challenge: '<base64url, from the server>',
    allowCredentials: [{ type: 'public-key', id: '<credential id>' }],     // optional
    userVerification: 'required',
    extensions: { prf: { eval: { first: '<base64url salt>' } } },           // optional, see PRF
};
```

Rules the JS wrapper checks before it calls native (the same options then work on both platforms):

- `rp.id` / `rpId` is `xaman.app`. No other domain.
- `rp.name`, `user.id`, `user.name`, `user.displayName` (can be empty), `challenge` and `pubKeyCredParams` are there.
- `pubKeyCredParams` has ES256 (`-7`). Apple passkeys have no other algorithm.
- Platform passkeys only: `authenticatorAttachment: 'cross-platform'` is refused.

### Error values

`create` and `get` reject with a `PasskeyError`. Its `code` is one of `PasskeyErrors`; its `message` has the native
detail (for logs, not for the user).

| Value | Meaning |
| --- | --- |
| `CANCELLED` | The user closed the sheet. |
| `NO_CREDENTIAL` | `get`: there is no passkey for this request. |
| `NOT_SUPPORTED` | The OS version, the device or the app binary has no passkeys, or the request asks what a platform passkey cannot do. |
| `NOT_CONFIGURED` | The device can have passkeys but is not set up (no screen lock, no passkey provider). |
| `DOMAIN_NOT_ASSOCIATED` | The OS found no association between this app and `xaman.app` (see "Server files"). |
| `INVALID_OPTIONS` | The options are not valid. No sheet was shown. |
| `CREDENTIAL_EXCLUDED` | `create`: a passkey of `excludeCredentials` is on this device. |
| `PRF_NOT_SUPPORTED` | The options ask for PRF and this OS version does not have it (iOS 16 and 17). No sheet was shown. |
| `IN_PROGRESS` | Another `create` or `get` is open. |
| `FAILED` | Anything else. |

How the native errors map:

| Value | iOS (`ASAuthorizationError`) | Android (Credential Manager exception type) |
| --- | --- | --- |
| `CANCELLED` | 1001 | `TYPE_USER_CANCELED`, WebAuthn `NotAllowedError`, `AbortError` |
| `NO_CREDENTIAL` | 1001 with the text "No credentials available" | `TYPE_NO_CREDENTIAL` |
| `NOT_CONFIGURED` | 1010 (iOS 26) | `TYPE_NO_CREATE_OPTIONS`, provider configuration |
| `DOMAIN_NOT_ASSOCIATED` | 1004 with the text "not associated with domain" | WebAuthn `SecurityError`; `DataError` with the text "RP ID cannot be validated" |
| `CREDENTIAL_EXCLUDED` | 1006 (iOS 18) | WebAuthn `InvalidStateError` |
| `NOT_SUPPORTED` | below iOS 16 | below Android 9, no provider, `NotSupportedError` |

iOS has no own code for "no passkey" and "domain not associated": the system reports them as 1001 and 1004, and
only the English text of the error tells them apart. When Apple changes that text, the values become `CANCELLED`
and `FAILED`.

Android: Google Play services reports a domain it cannot match with the app as a `SecurityError` or as a
`DataError` with the text "RP ID cannot be validated" (seen on a Samsung with Android 12, Play services 26.45).
Only the text tells that `DataError` apart from one about the options. When Google changes the text, the value
becomes `INVALID_OPTIONS`.

### PRF (a key from a passkey)

`extensions.prf` asks the passkey for a 32-byte output that is the same for the same passkey and the same salt
(`eval.first`). It never leaves the device except in the result.

- `create` with `prf: {}`: the result has `clientExtensionResults.prf.enabled` (true: this passkey can do PRF).
- `get` with `prf: { eval: { first } }`: the result has `clientExtensionResults.prf.results.first`.
- `get` can give values per credential: `prf: { evalByCredential: { '<credential id>': { first } } }`, only for
  credentials of `allowCredentials`.

`isPrfSupported()`:

- iOS: true on iOS 18 and later. Below that, a request with `extensions.prf` ends with `PRF_NOT_SUPPORTED` before
  any sheet, so a flow that needs the key does not make a passkey without it.
- Android: the passkey provider decides (for example Google Password Manager), not the Android version. True means
  "ask". The answer is in the result: no `prf` in `clientExtensionResults` means no PRF.

## OS limits

| | iOS | Android |
| --- | --- | --- |
| `isSupported()` true | iOS 16 and later | Android 9 (API 28) and later, with the system Credential Manager (Android 14 and later) or Google Play services (Android 9 to 13) |
| `isSupported()` false | iOS 15 (the deployment target) | Android 8 (API 26, 27: `minSdkVersion` is 26), or no provider |
| PRF | iOS 18 and later | by provider |
| `excludeCredentials` | iOS 17.4 and later; ignored below | yes |
| `preferImmediatelyAvailableCredentials` | yes | yes |
| Algorithm | ES256 (P-256) | ES256 asked; the provider decides |

Other notes:

- An app binary from before this module has no `PasskeyModule` (a newer JS bundle over the air on an older store
  build): `isSupported()` is false and `create` / `get` reject with `NOT_SUPPORTED`.
- iOS: the passkey is saved in the user's passkey provider (iCloud Keychain, or another one the user chose in
  Settings). iOS gives no attestation for these: `attestationObject` has format `none`. `attestation` and `timeout`
  of the options are not used.
- iOS gives `clientDataJSON` with origin `https://xaman.app`. Android gives origin
  `android:apk-key-hash:<base64url SHA-256 of the signing certificate>`: the server must accept that origin for the
  certificate of the store app.
- Android: only the callback methods of Credential Manager are used. Its Kotlin suspend methods need a newer
  `kotlinx-coroutines` than the 1.5.2 the app pins for the Tangem SDK.
- Android: `androidx.credentials` 1.3.0 and `credentials-play-services-auth` 1.3.0 have no native library (no
  16 KB page size question) and ask no permission.
- Always call through `Passkey` (the JS wrapper). It does the field checks for both platforms. The iOS module does
  them again; the Android module only checks that the options are JSON and gives the rest to the provider (a
  request without `rpId` then ends with what the provider says, for example `NO_CREDENTIAL`).
- Android: while the system sheet is open the app's activity is paused, and React Native does not run JS timers.
  A `setTimeout` around `create` / `get` does not fire until the sheet is closed.
- Android without a passkey provider that is set up (no Google account, no screen lock): the system still shows a
  sheet ("Create passkey on another device?"). The user closes it: `CANCELLED`.
- Dormant: nothing calls the module at start-up. iOS makes the module at the first JS call. Android makes every
  module of a package when React Native starts; the constructor of this one only keeps the context.

## Server files (NOT part of the app change)

Until both files are live, `create` and `get` end with `DOMAIN_NOT_ASSOCIATED` (or, on Android, with what the
provider says for a domain it cannot check).

### iOS: `https://xaman.app/.well-known/apple-app-site-association`

Add the `webcredentials` part. `applinks` stays as it is. The file today has `applinks` only.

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

- Serve it as now: HTTPS, status 200, no redirect, no sign-in.
- iPhones do not read the file from `xaman.app`. They read Apple's copy:
  `https://app-site-association.cdn-apple.com/a/v1/xaman.app`. Apple refreshes its copy after some time (hours, up
  to a day or more). An iPhone reads it when the app is installed or updated, and now and then after that.
- Developer portal: no change. `webcredentials` is part of the Associated Domains capability, and the App ID has
  that capability for `applinks`. The provisioning profiles stay valid.

### Android: `https://xaman.app/.well-known/assetlinks.json`

Add the relation `delegate_permission/common.get_login_creds` to the entry of the app. The file today has
`handle_all_urls` only.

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
      "sha256_cert_fingerprints":
        ["D1:62:97:A4:98:EC:8A:2B:88:F0:27:52:2F:C1:2F:4C:21:82:7B:C7:7A:F0:10:AD:3E:D7:A5:25:BC:EC:8A:1F"]
    }
  }
]
```

- The fingerprint must be the one of the certificate that signed the installed app. Check an APK with
  `apksigner verify --print-certs <apk>`. A build with another key (a debug build, a test build) is not associated
  until its fingerprint is in the list too.
- The release APKs that the store build puts on the network share (checked on build 581) have another certificate
  than the one in the file: SHA-256
  `87:C2:B2:19:0D:1C:83:E8:02:70:0F:C8:B1:7A:E7:E0:1E:FC:84:1C:B8:89:72:48:65:E4:86:01:70:86:FE:26`. A phone with an
  APK from the share is associated only when that fingerprint is in `sha256_cert_fingerprints` too. A test with the
  app from Google Play needs the fingerprint of the certificate Google Play signs with (Play Console → App
  integrity); confirm that it is the one in the file.
- Serve it as now: HTTPS, status 200, `Content-Type: application/json`, no redirect.

## Tests

| Test | What it covers |
| --- | --- |
| `src/common/libs/__tests__/passkey.test.ts` | The JS wrapper with a mock of the native module: validation, error values, results, no native look-up at import. With a software authenticator: the results can be verified by a server (P-256 signature, PRF passed through). |
| `ios/XamanTests/PasskeyTest.swift` | iOS: base64url, options, error mapping, responses, invalid options end before the sheet. |
| `android/.../Passkey/__tests__/passkeyErrors.test.ts` | Android: the error value for every Credential Manager exception type (compiles and runs `PasskeyErrors.java`). |

What ran on a device before the server files were live (Release builds of this change, calls made through a
temporary test hook that is not in the repository):

| Device | `isSupported` / `isPrfSupported` | `create` | `get` |
| --- | --- | --- | --- |
| iOS 26.5 simulator | true / true | `DOMAIN_NOT_ASSOCIATED` (system error 1004) | `DOMAIN_NOT_ASSOCIATED` |
| Android 16 emulator (API 36, system Credential Manager, no account) | true / true | system sheet, closed: `CANCELLED` | no passkey: `NO_CREDENTIAL`; sheet closed: `CANCELLED` |
| Android 13 emulator (API 33, Google Play services) | true / true | `DOMAIN_NOT_ASSOCIATED` (WebAuthn `SecurityError`) | `NO_CREDENTIAL` |
| Samsung SM-M215F (Android 12, Google Play services 26.45, Google account) | true / true | `DOMAIN_NOT_ASSOCIATED` (`DataError` "RP ID cannot be validated") | no passkey: `NO_CREDENTIAL`; sheet closed: `CANCELLED` |

Not run on a device: a real passkey, a real signature, PRF output, `CREDENTIAL_EXCLUDED`, `NOT_CONFIGURED`,
iOS 15 to 17 and Android 8 (no simulator or emulator image for them on the build Mac).

### A check with real phones (after the server files are live)

A unit test cannot make a real passkey. Do this once per platform, with a store build (or TestFlight build) that
has this module, on a phone with a screen lock and a passkey provider (iCloud Keychain; Google Password Manager).

1. Confirm the server files: both URLs above give the new JSON, and for iOS Apple's copy
   (`https://app-site-association.cdn-apple.com/a/v1/xaman.app`) has `webcredentials`. Install or update the app
   after that.
2. `Passkey.isSupported()` is true. `Passkey.isPrfSupported()` is true on iOS 18 and later and on Android.
3. `Passkey.create(...)` with a new random 32-byte challenge, `extensions: { prf: {} }`. Expect the system sheet,
   then a result. Save the result as `create.json`. Expect `clientExtensionResults.prf.enabled` true.
4. `Passkey.get(...)` with a new challenge, `allowCredentials` with the id of step 3, and
   `extensions: { prf: { eval: { first: '<a fixed base64url salt>' } } }`. Save the result as `get1.json`.
5. Do step 4 again with a new challenge and the same salt. Save as `get2.json`.
6. Check the three results:

   ```bash
   node scripts/passkey-verify.js --registration create.json --assertion get1.json --assertion get2.json
   ```

   Expect `registration OK`, two lines `assertion OK ... P-256 signature valid`, and `PRF OK: 2 assertions gave the
   same output`. The origin in the output is `https://xaman.app` on iOS and `android:apk-key-hash:...` on Android.
7. Error values: close the sheet (`CANCELLED`); `get` with `allowCredentials` of an unknown id and
   `preferImmediatelyAvailableCredentials: true` (`NO_CREDENTIAL`); `create` with `excludeCredentials` of the id of
   step 3 (`CREDENTIAL_EXCLUDED`, iOS 18 and later, Android).
8. Older OS: on an iOS 15 device or simulator `isSupported()` is false and `create` rejects with `NOT_SUPPORTED`;
   on iOS 16 or 17 a request with `extensions.prf` rejects with `PRF_NOT_SUPPORTED`.
9. Delete the test passkey in the phone's password settings.
