# Vault store: a secure key-value store and hardware-bound keys for JS

The native vault module (`VaultManagerModule`) has a general secure key-value store and hardware-bound keys for
JS, with one API on iOS and Android.

- JS: [`src/common/libs/vaultStore.ts`](../src/common/libs/vaultStore.ts) (`VaultStore`, `HardwareKeys`)
- iOS: `ios/Xaman/Libs/Security/Vault/Store/` (`VaultStore.swift`, `VaultManager+Store.m`)
- Android: `android/app/src/main/java/libs/security/vault/store/` (`VaultStoreCore`, `VaultStoreAndroid`,
  `HardwareKeys`, `DeviceAuthentication`, `VaultStoreBridge`) and the methods at the end of `VaultManagerModule.java`

Nothing in the app uses these functions yet: they are there so that a feature can be built in JS and can change
with an OTA update. The vault functions, the vault items and their format are not changed. The only change to the
existing code is that the wipe functions also remove the store (see "Wipe").

## Rules

- **Own namespace.** The store cannot read, list, change or delete a vault entry, the storage encryption key or the
  device identifier, and the vault functions do not see the items of the store (see "Where the data is").
- **This device only.** Every item and key is bound to the device. None is part of a back-up, and none is there
  after a restore to another device or after the app is installed again on Android (see "What is bound to the
  device").
- **Wipe.** `clearStorage` and `wipeLocalDatastore` of the vault module remove every item and key of the store.
- **Dormant.** No code runs, and no file or key is made, before JS calls a function of the store.
- **A failed write keeps the value of before.** `setItem` stores the new value first (a new keychain item on iOS, a
  new Keystore key and a new entry on Android) and deletes the item / key of before only after that. When any step
  fails, `getItem` gives the value of before.
- **Only `getItem` can ask for authentication.** `setItem`, `hasItem`, `listKeys` and `removeItem` never touch the
  protected value of an item. On iOS this needs an index (see "Where the data is"): a keychain query that touches
  an item with an access control asks for the authentication on a real iPhone, also when it reads attributes only.
- No error text holds a stored value, and none holds the name of an item or key: the text of a native error goes
  through the filter of the crypto module, and on Android a Keystore alias of the store in that text becomes
  `[alias]`. The code of the store writes no log line. On Android the cipher storage of the vaults, which the store
  uses as it is for items without authentication, writes a log line (logcat) when a Keystore operation fails; that
  line can hold the Keystore alias of the item, which holds the name of the item, and never a value.
- Calls run one at a time on an own queue (iOS) / thread (Android), not on the UI thread and not on the queue of
  the vault functions.
- **One authentication prompt at a time.** iOS: a call that waits for the user's authentication holds up all later
  calls of the store. Android: while the prompt of a call shows, calls that need no authentication go on; a call
  that needs one waits for that prompt to end and then runs again (after a success it is inside the 10 seconds and
  needs no prompt of its own; after a cancel it shows its own prompt).

## API: key-value store

`import VaultStore from '@common/libs/vaultStore'`

| Function | Result |
|---|---|
| `getInfo()` | The limits and what the device can do (see "Info") |
| `setItem(key, value, options?)` | Stores the value. Replaces the item with this key, whatever its options were. |
| `getItem(key, options?)` | The value, or `null` when there is no item with this key |
| `removeItem(key)` | `true` when there was an item |
| `hasItem(key)` | `true` when there is an item. Never asks for authentication. |
| `listKeys()` | The keys of all items, sorted. Never asks for authentication. |

| Limit | Value |
|---|---|
| `key` | 1 to 128 characters of `A-Z a-z 0-9 . _ -`. Upper and lower case are different keys. |
| `value` | A string of at most 8192 bytes in UTF-8. Binary data: hex or base64. |
| Number of items | No limit in the store. It is made for a small number of small secrets: on Android every item has its own Keystore key. |

Options:

| Option | Function | Meaning |
|---|---|---|
| `requireAuthentication: true` | `setItem` | Every read of the item needs a device authentication: biometrics or the device passcode. Needs a device with a passcode / screen lock, else `AUTH_NOT_AVAILABLE`. A write does not ask for authentication. |
| `prompt` | `getItem` | The text that the system shows when it asks. Pass a translated text; the default is the English word "Authenticate". |

"This device only" is not an option: it is always on, as for the vault items.

How the authentication works:

| | iOS | Android |
|---|---|---|
| What asks | The keychain, when the value is read (`.userPresence`: Face ID / Touch ID, with the device passcode as the other way in) | The module shows the system prompt (biometrics, with the device PIN / pattern / password as the other way in) when the Keystore refuses the key |
| How often | Every read | A read is possible for 10 seconds after a device authentication. The unlock of the phone is such an authentication: a read in the first 10 seconds after an unlock does not ask. `getInfo().authenticationValiditySeconds` gives the number. |
| New fingerprint / face | The item stays | The item stays |
| Passcode / screen lock removed | Not tested. The item has the protection class `WhenUnlockedThisDeviceOnly` and the access control `.userPresence`; do not count on the item to be readable after the passcode is removed | The Keystore makes the key unusable: the item cannot be read again (`OPERATION_FAILED`); remove it and write it again |
| Android 8 to 10 (API 26 to 29) | | The prompt of these versions cannot ask for "a strong biometric or the device credential", so it also takes a biometric of the weak class (a face unlock without secure hardware). Such a biometric does not open a Keystore key: the user authenticates, and the call rejects with `AUTH_FAILED` ("the key stays locked"). The user must use the PIN / pattern / password or a fingerprint. |
| Another prompt of the app shows (Android) | | One Activity has one system prompt. When a prompt of the app's biometric module shows, a call of the store that needs authentication rejects with `AUTH_FAILED` (`native.message`: "another authentication prompt is showing") and shows nothing. When the prompt of the store goes away and gives no result (the Activity was destroyed, or another prompt took its place), the store tries the key once: the call resolves when the user did authenticate, else it rejects with `AUTH_CANCELLED`. The biometric module of the app is not changed: do not start its prompt while a call of the store waits for authentication. |

## API: hardware-bound keys

`import { HardwareKeys } from '@common/libs/vaultStore'`

A P-256 key pair that is made inside the Secure Enclave (iOS) or the Android Keystore. The private key cannot be
read or exported: the app can only ask the hardware to use it.

| Function | Result |
|---|---|
| `create(keyId, { purpose, requireAuthentication?, strongBox? })` | Makes the key. `ALREADY_EXISTS` when a key with this id exists. Gives the key info. |
| `getInfo(keyId)` | `{ keyId, algorithm: 'p256', purpose, requireAuthentication, hardware, publicKey }`, or `null` |
| `getPublicKey(keyId)` | The public key (65 bytes, hex: `04 \| X \| Y`), or `null` |
| `sign(keyId, data, options?)` | ECDSA signature. Key of purpose `sign`. |
| `keyAgreement(keyId, publicKey, options?)` | ECDH: the 32-byte x coordinate. Key of purpose `keyAgreement`. |
| `delete(keyId)` | `true` when there was a key. A deleted key cannot be made again. |
| `list()` | The ids of all keys of the store, sorted |

- `keyId`: 1 to 64 characters of `A-Z a-z 0-9 . _ -`.
- `purpose`: `'sign'` or `'keyAgreement'`. A key has one purpose; a call for the other purpose is `INVALID_INPUT`.
- `requireAuthentication: true`: every use of the private key needs a device authentication, with the same rules
  as for an item (iOS: every use; Android: 10 seconds after a device authentication). `getInfo`, `getPublicKey`,
  `list` and `delete` never ask.
- `sign` options: `encoding` (`'hex'` default, `'base64'`) for `data` and the result; `hash`: `'sha256'` (default,
  signs SHA-256 of `data`) or `'none'` (`data` is a 32-byte digest); `format`: `'raw'` (default, `r | s`, 64 bytes)
  or `'der'`; `prompt`.
- `keyAgreement`: `publicKey` is the 65-byte uncompressed P-256 point of the other side. Put the result through a
  key derivation (HKDF of the crypto module, [crypto-module.md](crypto-module.md)) before use as a key.
- Signatures are randomized (a new nonce for each signature). `CryptoPrimitives.verify` with `algorithm: 'p256'`
  checks them.

`hardware` in the key info:

| Value | Meaning |
|---|---|
| `secureEnclave` | iOS: the key is in the Secure Enclave |
| `strongBox` | Android 12 and later: the key is in the StrongBox secure element |
| `trustedEnvironment` | Android 12 and later: the key is in the trusted execution environment (TEE) |
| `secureHardware` | Android 8 to 11: the key is in secure hardware; the system does not say which |
| `software` | The key is not in secure hardware: an iOS simulator, an emulator, or a device without a hardware Keystore |

Android and StrongBox: a new key goes to StrongBox when the device has it (`strongBox: false` turns this off); when
StrongBox refuses the key (not available at that time, or it does not do the purpose) the key is made in the TEE.
The key info says where the key is. An app that needs StrongBox checks `hardware` after `create` and deletes a key
that is somewhere else.

## Info

`VaultStore.getInfo()`:

```ts
{
  version: 1,
  platform: 'ios' | 'android',
  osVersion: '26.5.0' | '16',
  osApiLevel: 36,                        // Android only
  maxKeyLength: 128, maxValueBytes: 8192, maxKeyIdLength: 64,
  authentication: boolean,               // the device has a passcode / screen lock
  authenticationValiditySeconds: 10,     // Android only
  clearPending: false,                   // true: a wipe could not remove all of the store (see "Wipe")
  hardwareKeys: {
    available: boolean,
    hardware: 'secureEnclave' | 'strongBox' | 'trustedEnvironment' | 'software',
    algorithms: ['p256'],
    purposes: ['sign', 'keyAgreement'],
  },
}
```

| | iOS 15 and later | Android 8 to 11 (API 26 to 30) | Android 12 and later (API 31+) |
|---|---|---|---|
| Key-value store, `requireAuthentication` | yes | yes | yes |
| Hardware-bound key, `sign` | yes (Secure Enclave) | yes (TEE; StrongBox from Android 9 on devices that have it) | yes |
| Hardware-bound key, `keyAgreement` | yes | no: `NOT_SUPPORTED` (the Keystore has no key agreement) | yes |
| `hardwareKeys.purposes` | `sign`, `keyAgreement` | `sign` | `sign`, `keyAgreement` |
| `hardwareKeys.hardware` | `secureEnclave` (`software` on a simulator) | `strongBox` or `trustedEnvironment`: what a new key will ask for | the same |

## Errors

A failed call rejects with a `VaultStoreError` (`code`, `operation`, `message`, `native`):

| `code` | Meaning |
|---|---|
| `INVALID_INPUT` | A parameter is missing or has the wrong type, form, length or value; a key is used for the other purpose |
| `NOT_FOUND` | No hardware-bound key with this id (`sign`, `keyAgreement`) |
| `ALREADY_EXISTS` | A hardware-bound key with this id exists (`create`) |
| `NOT_SUPPORTED` | The function does not exist on this device / OS version / app version |
| `AUTH_CANCELLED` | The user closed the system authentication |
| `AUTH_FAILED` | The system authentication failed or is not possible now (too many wrong tries, the device is locked, the app is not in front) |
| `AUTH_NOT_AVAILABLE` | The device has no passcode / screen lock |
| `OPERATION_FAILED` | Any other failure of the native code |

`error.native` (every field is optional):

| Field | Platform | Content |
|---|---|---|
| `platform`, `operation` | both | `'ios'` or `'android'`; the native method name (`storeGetItem`, `hardwareKeySign`, ...) |
| `code` | both | The value that the native code gave, before the mapping in JS |
| `osStatus` | iOS | The `OSStatus` of the keychain or key call (for example `-128`, `errSecUserCanceled`) |
| `domain`, `nativeCode` | iOS | Domain and code of the underlying `NSError` (for example `com.apple.LocalAuthentication`, `-2`) |
| `exceptionClass` | Android | The class name of the exception (for example `android.security.KeyStoreException`) |
| `authenticationError` | Android | The error value of the system prompt (`androidx.biometric.BiometricPrompt.ERROR_*`) |
| `message` | both | The text of the native error, after the filter of the crypto module ([crypto-module.md](crypto-module.md), "Rules"); on Android a Keystore alias of the store is replaced by `[alias]` |

How this is sent: iOS rejects with an `NSError` of the domain `XamanVaultStore` whose `userInfo` holds `code`,
`operation`, `platform`, `osStatus`, `nativeDomain`, `nativeCode`, `nativeMessage`. Android rejects with a
`userInfo` map that holds `operation`, `platform`, `exceptionClass`, `exceptionMessage`, `authenticationError`. The
mapping to `code` is `toVaultStoreErrorCode` in `vaultStore.ts`: it is JS, so it can change with an OTA update. A
native value that JS does not know becomes `OPERATION_FAILED`, and `error.native.code` keeps the value.

When the native module does not have a function (a JS bundle on an older native build), the JS layer rejects with
`NOT_SUPPORTED` without a native call.

## Where the data is

| | iOS | Android |
|---|---|---|
| Item | Two keychain items of the class generic password. The value: service `app.xaman.vaultstore`, account = `<key>#<generation>` (8 hex characters, new for each write), data = the value (UTF-8). The index entry: service `app.xaman.vaultstore.index`, account = `<key>`, data = the generation of the value; it never has an access control | One entry `item.<key>` = `<generation>:<envelope>` in the preferences file `XAMAN_VAULT_STORE`, encrypted with a Keystore key of that write (`generation`: 8 hex characters, new for each write) |
| Protection | The access group of the vault items (`group.app.xaman`; the default group in a build without the app group, as for the vaults) and their protection class: `WhenUnlockedThisDeviceOnly` | The cipher storage of the vaults, used as it is (`CipherStorageKeystoreAesGcm`: AES-256-GCM, a key in StrongBox when the device has it, else in the TEE), alias `app.xaman.vaultstore.item.<key>#<generation>`. The key name is encrypted with the value: an entry that is copied to another name does not open. |
| Item with `requireAuthentication` | The value item has an access control: `WhenUnlockedThisDeviceOnly` + `.userPresence`. The index entry has none | A one-time AES-256-GCM key encrypts the value; an RSA-2048 Keystore key (alias `app.xaman.vaultstore.auth.<key>#<generation>`, OAEP with SHA-256, usable for 10 seconds after a device authentication) wraps that key. A write uses the public key only. |
| Hardware-bound key | Keychain class key, P-256 in the Secure Enclave, application tag `app.xaman.vaultstore.key.<keyId>`, access control `WhenUnlockedThisDeviceOnly` + `.privateKeyUsage` (+ `.userPresence`), the access group of the vault items | Keystore alias `app.xaman.vaultstore.key.<keyId>`, P-256, purpose `SIGN` (digests SHA-256 and NONE) or `AGREE_KEY` |

Why the namespaces cannot meet:

| Other data | Where it is | Why the store cannot reach it |
|---|---|---|
| Vault entries, storage encryption key (iOS) | Keychain class internet password | Every query of the store names the class generic password and one of its two services (`app.xaman.vaultstore`, `app.xaman.vaultstore.index`) |
| Device identifier (iOS) | Generic password with its own service and account | The service of every query of the store is one of its two services |
| Key of the biometric module (iOS) | Class key, tag `BiometricModuleKey` | The store only names tags with the prefix `app.xaman.vaultstore.key.` |
| Vault entries, storage encryption key (Android) | Preferences file `RN_KEYCHAIN`; Keystore aliases = the vault names | The store opens only `XAMAN_VAULT_STORE`, and only names aliases with the prefix `app.xaman.vaultstore.`; a key name cannot hold `:` or `/` |
| Device identifier, key of the biometric module (Android) | Other preferences / another alias | The same |

The other direction: the vault functions read internet password items (iOS) and `RN_KEYCHAIN` entries (Android)
only, so a vault name that is the same as a store key is another item.

One name space is shared on Android: the Keystore aliases. The alias of a vault is the vault name, so a vault with
the name `app.xaman.vaultstore.item.<key>#<generation>` would use the same Keystore key as that store item. The
app makes no vault name of this form (`#` cannot be in a store key, and the prefix is not a vault name of the
app); the store has no check for it, because the vault code is not changed.

## What is bound to the device

| Data | Device back-up / restore to another device | App removed and installed again |
|---|---|---|
| Item (iOS) | Not in a back-up that another device can read (`ThisDeviceOnly`): gone on another device | iOS keeps keychain items when an app is removed. At the first start of a new install the app calls `clearStorage` when it finds the storage encryption key of the old install (`src/app.tsx`); that call now removes the store too. Do not count on an item to be there, or to be gone, after a new install. |
| Item (Android) | The app has back-ups off, and the Keystore key cannot leave the device: gone | Gone (preferences and Keystore keys are deleted with the app) |
| Hardware-bound key | Never leaves the Secure Enclave / Keystore: gone on another device | iOS: as an item. Android: gone. |
| Anything that was encrypted with, or agreed with, a hardware-bound key | Cannot be opened again without the key | The same |

A feature that needs a value after a restore must be able to make the value again (for example from the account
secret) or must keep it somewhere else.

## Wipe

`VaultManagerModule.clearStorage()` and `wipeLocalDatastore()` now also remove the store, as their last step:

- iOS: after the existing `[Keychain clear]`, `[VaultStore clear]` deletes the generic password items of the two
  services of the store and the keys with the tag prefix of the store, in every access group of the app.
- Android: after the existing `keychain.clear()`, `VaultStoreAndroid.clearAll` deletes every Keystore alias with the
  prefix `app.xaman.vaultstore.` and then the preferences file `XAMAN_VAULT_STORE`. The keys go first: without its
  key an entry cannot be read, also when the file cannot be deleted.

The wipe of the store never throws and never stops the wipe: the steps of `wipeLocalDatastore` after it run as they
did before. When something of the store could not be removed, the store remembers it (in memory, until the process
ends): the next call of the store finishes the wipe before it does anything else, and `getInfo().clearPending` is
`true` until that worked. The file is deleted, not written empty: on Android a write that failed leaves an empty
map in memory, and an "empty" write after it would be skipped and would report a success.

## Tests

| Test | Where | What |
|---|---|---|
| iOS | `ios/XamanTests/VaultStoreTest.swift` | Set / get / remove / list, limits, keychain attributes, the value item and the index entry, a failed overwrite keeps the value (the add fails, the index write fails), namespace separation in both directions (vault entries, storage encryption key, device identifier), authentication items, hardware-bound keys (sign, key agreement, purposes, namespace), wipe, the module entry point, error values |
| Android (JVM) | `android/app/src/test/java/libs/security/vault/store/VaultStoreCoreTest.java` | The rules of the store with storage and keys in memory: set / get / remove / list, limits, namespace, binding of a value to its name, authentication flow, failures, a failed overwrite keeps the value (4 ways to fail), no key name in an error text |
| JS layer | `src/common/libs/__tests__/vaultStore.test.ts` | Arguments, results, error mapping, not imported by the app |
| Existing vault tests | `ios/XamanTests/VaultMangerTest.m`, `CipherTest.m`, jest | Unchanged, and pass |

The Android Keystore, the real preferences file, the wipe (`clearStorage`), the hardware-bound keys and the system
authentication (one prompt for calls at the same time) need a device. No automated test of the repository runs
them: they are checked through the native module in a Release build on an emulator, with a test hook that is not
part of the app. An instrumented Android test for them does not exist yet.

What a simulator cannot show:

- An iOS simulator has no Secure Enclave: the hardware-bound keys are software keys of the keychain there (code
  that is compiled for the simulator only), so that the same tests run.
- An iOS simulator does not enforce the access control of a keychain item: it gives the value of an item with
  `requireAuthentication` without any authentication. The tests check on a simulator that the item and the key
  have the access control; that iOS asks for Face ID / Touch ID / the passcode needs a real iPhone. For the same
  reason a simulator cannot show that a call does not ask: the first run on a real iPhone showed that a query
  for the attributes of a protected item authenticates (1.7 s with Face ID), and the index is the answer to that.
- An Android emulator has no StrongBox.
