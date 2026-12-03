# Crypto module: native primitives for JS

The native crypto module (`CryptoModule`) exports a set of crypto primitives to JS, with the same API, the same
limits, the same results and the same error values on iOS and Android.

- JS: [`src/common/libs/cryptoPrimitives.ts`](../src/common/libs/cryptoPrimitives.ts)
- iOS: `ios/Xaman/Libs/Security/Crypto/` (`CryptoPrimitives.swift`, `Secp256k1.m`, `Kdf.c` + `vendor/`, `Mldsa.c`,
  the methods in `Crypto.m`)
- Android: `android/app/src/main/java/libs/security/crypto/` (`CryptoPrimitives.java`, `EcdsaSignature.java`, the
  methods in `CryptoModule.java`)

Nothing in the app uses these functions yet: they are there so that a feature can be built in JS and can change
with an OTA update. Transaction signing stays in JS. The functions that the app used before (`sha1`, `sha256`,
`sha512`, `hmac256`, `randomKey`, `randomKeySync`) and the vault cipher code are not changed.

## Rules

- Binary values go in and come out as strings: lower case hex (default) or standard base64 with padding
  (`encoding: 'base64'`). The encoding applies to all binary values of the call. Hex input can be upper or lower case.
- No function writes a log line. No error text of the module holds a parameter value. The text of a native error
  goes through a filter that removes: hex in groups with a space or colon between them (the description of `NSData`,
  a hex dump; the run starts and ends at a word boundary), a list of 8 or more decimal byte values (the text of `Arrays.toString`), a hex run of 16 characters
  or more, and a base64 / base64url run of 40 characters or more. A binary value in another form (for example
  octal, or shorter than these lengths) is not covered; no error path of the module makes such a text.
- No code runs before JS calls a function. The first secp256k1 call makes the libsecp256k1 context (iOS); the first
  key derivation call makes the worker thread / queue.
- Keys that go through this API are in JS memory. For a key that must not leave the hardware, use the hardware-bound
  keys of the vault store ([vault-store.md](vault-store.md)).
- Key derivation (`pbkdf2`, `scrypt`, `argon2id`) runs on its own serial thread (Android) / queue (iOS), one call at
  a time; a call cannot be cancelled, so a running call holds up the key derivation calls after it. The limits on the
  total work of one call ("Limits") keep that time to seconds.
- The other functions run one at a time on a second thread of the module (Android) / the method queue of the module
  (iOS). They take from microseconds (a small input) to tens of milliseconds (an input of megabytes: the hex or
  base64 conversion of 8 MiB is most of that time). No function does its work on the UI thread or on the thread
  that all native modules share.
- AES-CBC has no authentication. `aesDecrypt` with `mode: 'cbc'` tells a correct padding (success) from an incorrect
  one (`DECRYPT_FAILED`): where an attacker can send ciphertexts and can see that difference, this is a padding
  oracle. Use `mode: 'gcm'` for new data; use CBC only to read data of an existing format, and authenticate the
  ciphertext (for example with `hmac`) before the decrypt.

## API

`import CryptoPrimitives from '@common/libs/cryptoPrimitives'`. Every function takes one object and returns a
promise.

| Function | Parameters | Result |
|---|---|---|
| `getCapabilities()` | none | See "Capabilities" |
| `digest` | `hash`, `data` | The hash |
| `hmac` | `hash`, `key` (1 byte or more), `data` | The MAC (full length) |
| `aesEncrypt` | `mode: 'gcm'`, `key` (32 bytes), `iv` (12 to 64 bytes), `data`, `aad?` | `{ ciphertext, tag }` (16-byte tag) |
| `aesEncrypt` | `mode: 'cbc'`, `key` (32 bytes), `iv` (16 bytes), `data` | `{ ciphertext }` (PKCS#7 padding) |
| `aesDecrypt` | `mode: 'gcm'`, `key`, `iv`, `data`, `tag` (16 bytes), `aad?` | The clear data |
| `aesDecrypt` | `mode: 'cbc'`, `key`, `iv`, `data` | The clear data |
| `pbkdf2` | `hash`, `password` (1 byte or more), `salt`, `iterations` (1 to 10,000,000), `length` (1 to 1024); see "Limits" for the total work | The key |
| `hkdf` | `hash`, `ikm` (1 byte or more), `salt?`, `info?`, `length` (1 to 255 × hash length) | The key (RFC 5869) |
| `scrypt` | `password` (1 byte or more), `salt`, `N` (power of 2), `r` (1 to 64), `p` (1 to 16), `length` (1 to 1024); see "Limits" | The key (RFC 7914) |
| `argon2id` | `password` (1 byte or more), `salt` (8 bytes or more), `iterations` (1 to 64), `memoryKiB` (8 × `parallelism` to 65536), `parallelism` (1 to 16), `length` (4 to 1024), `secret?`, `associatedData?` | The key (Argon2id version 1.3, RFC 9106) |
| `generateKeyPair` | `algorithm`, `compressed?` | `{ privateKey, publicKey }` |
| `getPublicKey` | `algorithm`, `privateKey`, `compressed?` | The public key |
| `sign` | `algorithm`, `privateKey`, `data`, `hash?`, `format?`, `context?` | The signature |
| `verify` | `algorithm`, `publicKey`, `data`, `signature`, `hash?`, `format?`, `context?` | `true` or `false` |
| `keyAgreement` | `algorithm`, `privateKey`, `publicKey` | The shared secret (32 bytes) |
| `kemEncapsulate` | `algorithm`, `publicKey` | `{ ciphertext, sharedSecret }` |
| `kemDecapsulate` | `algorithm`, `privateKey`, `ciphertext` | The shared secret (32 bytes) |
| `mldsaPublicKey` | `parameterSet`, `seed` or `secretKey` | The public key. See "ML-DSA" |
| `mldsaSign` | `parameterSet`, `seed` or `secretKey`, `data`, `context?`, `preHash?`, `externalMu?`, `deterministic?` | The signature |
| `mldsaVerify` | `parameterSet`, `publicKey`, `data`, `signature`, `context?`, `preHash?`, `externalMu?` | `true` or `false` |

`hash`: `'sha256'` or `'sha512'`.

### Keys

| `algorithm` | Use | Private key | Public key |
|---|---|---|---|
| `x25519` | `keyAgreement` | 32 bytes (RFC 7748) | 32 bytes |
| `ed25519` | `sign`, `verify` | 32-byte seed (RFC 8032) | 32 bytes |
| `p256` | `sign`, `verify`, `keyAgreement` | 32-byte scalar, big-endian, 1 to n − 1 | 65 bytes: `04 \| X \| Y`. The compressed form is not accepted. |
| `secp256k1` | `sign`, `verify`, `keyAgreement` | 32-byte scalar, big-endian, 1 to n − 1 | 33 bytes compressed (default) or 65 bytes with `compressed: false`. Both forms are accepted as input. |
| `mlkem768`, `mlkem1024` | `kemEncapsulate`, `kemDecapsulate` | The 64-byte seed `d \| z` of FIPS 203 | The encapsulation key (1184 / 1568 bytes) |
| `mldsa65`, `mldsa87` | `sign`, `verify` | The 32-byte seed of FIPS 204 | The public key (1952 / 2592 bytes) |

### Signatures

- `ed25519`: `data` is the message. 64-byte signature. `verify` gives `false` for a public key of small order (the
  8 such points, the identity included, in every encoding): with such a key a signature can verify for any message,
  and the system libraries do not agree on them.
- `p256`, `secp256k1`: ECDSA.
  - `hash: 'sha256'` (default) signs SHA-256 of `data`. `hash: 'none'` takes `data` as the 32-byte digest. For an XRPL
    digest (the first half of SHA-512): make the digest in JS or with `digest`, then use `hash: 'none'`.
  - `format: 'raw'` (default) is `r | s`, 64 bytes. `format: 'der'` is the ASN.1 form; only strict DER is accepted.
  - `secp256k1`: the nonce is the one of RFC 6979 and the signature always has low S, so the same key and digest give
    the same signature on both platforms (and the same bytes as `ripple-keypairs` / `elliptic` with `canonical`).
    This is also true for a digest of n or above with `hash: 'none'`: RFC 6979 reduces the digest mod n before it
    makes the nonce, and the iOS code does that before it calls libsecp256k1 (which does not).
    `verify` accepts only signatures with low S.
  - `p256`: the system libraries make a new random nonce for each signature.
- `mldsa65`, `mldsa87`: `data` is the message, `context` the optional context string (at most 255 bytes). Signatures
  are randomized ("hedged"). This is CryptoKit, iOS 26 and later only. **Use the functions of "ML-DSA" for new
  work:** they are the same on every device and OS version, have ML-DSA-44 and all options. The two
  implementations give the same public key for a seed and accept the signatures of each other (the test
  `testMldsaEngineAgainstCryptoKit`, which needs an iOS 26 or later simulator: the CI simulator is iOS 18, so
  that test and the CryptoKit path do not run in CI).
- `verify` gives `false` for a signature or a public key of the correct length that is not valid. It rejects only when
  a parameter is missing or has the wrong form, or when the public key has the wrong length (`INVALID_INPUT`). A
  signature of the wrong length is `false`.
- `getCapabilities().deterministicSignature` names the algorithms that give the same signature for the same input on
  this platform: `['secp256k1']` on iOS (Ed25519 of CryptoKit is randomized), `['ed25519', 'secp256k1']` on Android.
  A signature of one platform is always accepted by the other one.

### Key agreement

- `x25519`: the 32-byte output of RFC 7748. An all-zero output (a public key of low order) is refused with
  `INVALID_KEY`.
- `p256`, `secp256k1`: the 32-byte x coordinate of the shared point. A public key that is not on the curve is refused
  with `INVALID_KEY`.
- The result is not a key: put it through `hkdf`.

## Errors

A failed call rejects with a `CryptoPrimitiveError`:

```ts
error.code       // the stable value, see below
error.operation  // 'aesDecrypt'
error.message    // a fixed English text of the native code, without parameter values
error.native     // the facts of the native error
```

| `code` | Meaning |
|---|---|
| `INVALID_INPUT` | A parameter is missing or has the wrong type, encoding, length or value, or is above a limit |
| `INVALID_KEY` | A key of the correct length that is not a valid key for the algorithm |
| `NOT_SUPPORTED` | The operation or algorithm does not exist on this device / OS version / app version |
| `DECRYPT_FAILED` | AES: the tag does not match (GCM), or the padding or block count is not correct (CBC) |
| `OPERATION_FAILED` | Any other failure of the native code |

`error.native` (every field is optional):

| Field | Platform | Content |
|---|---|---|
| `platform` | both | `'ios'` or `'android'` |
| `operation` | both | The function name |
| `code` | both | The value that the native code gave, before the mapping in JS |
| `domain`, `nativeCode` | iOS | Domain and code of the underlying `NSError` (for example `CryptoKit.CryptoKitError`, `3`) |
| `osStatus` | iOS | The `OSStatus` / CommonCrypto status / corecrypto error, when the failure has one |
| `exceptionClass` | Android | The class name of the exception (for example `javax.crypto.AEADBadTagException`) |
| `message` | both | The text of the native error, filtered as "Rules" says |

How this is sent: iOS rejects with an `NSError` of the domain `XamanCrypto` whose `userInfo` holds `code`,
`operation`, `platform`, `nativeDomain`, `nativeCode`, `osStatus`, `nativeMessage`. Android rejects with a
`userInfo` map that holds `operation`, `platform`, `exceptionClass`, `exceptionMessage`. The mapping from these facts
to `code` is `toCryptoErrorCode` in `cryptoPrimitives.ts`: it is JS, so it can change with an OTA update. A native
value that JS does not know becomes `OPERATION_FAILED`, and `error.native.code` keeps the value.

When the native module does not have a function (a JS bundle on an older native build), the JS layer rejects with
`NOT_SUPPORTED` without a native call.

## Capabilities

`getCapabilities()` gives:

```ts
{
  version: 1,
  platform: 'ios' | 'android',
  osVersion: '26.5.0' | '16',        // Android: Build.VERSION.RELEASE
  osApiLevel: 36,                    // Android only
  encodings: ['hex', 'base64'],
  digest: ['sha256', 'sha512'], hmac: ['sha256', 'sha512'],
  aes: ['gcm', 'cbc'],
  pbkdf2: ['sha256', 'sha512'], hkdf: ['sha256', 'sha512'],
  scrypt: true, argon2id: true,
  keyPair: [...], signature: [...], keyAgreement: ['x25519', 'p256', 'secp256k1'], kem: [...],
  deterministicSignature: [...],
  limits: { maxDataBytes: 8388608, gcmIvMinBytes: 12, gcmIvMaxBytes: 64, kdfMaxOutputBytes: 1024,
            kdfMaxHashedBytes: 67108864, pbkdf2MaxIterations: 10000000, pbkdf2MaxWork: 10000000,
            scryptMaxMemoryBytes: 68157440, scryptMaxR: 64, scryptMaxP: 16, scryptMaxWork: 4194304,
            argon2MaxMemoryKiB: 65536, argon2MaxIterations: 64, argon2MaxParallelism: 16, argon2MaxWork: 1048576 },
}
```

`mldsa` (the ML-DSA engine, the same on every device that has it) and its two limits:

```ts
  mldsa: { engine: 'mldsa-native v2.1.0 (C)', version: 1, parameterSets: [44, 65, 87], keyForms: ['seed', 'secretKey'],
           preHash: ['sha224', 'sha256', 'sha384', 'sha512', 'sha512-224', 'sha512-256', 'sha3-224', 'sha3-256',
                     'sha3-384', 'sha3-512', 'shake128', 'shake256'],
           externalMu: true, deterministic: true, hedged: true },
  limits: { ..., mldsaMaxContextBytes: 255, mldsaMaxMessageBytes: 8388608 }
```

A build without the engine has no `mldsa` value, and the three functions reject with `NOT_SUPPORTED`.
`mldsa.version` is the number of the set of parameter names and options that the build knows (see "ML-DSA",
"Parameter names").

What depends on the platform and OS version:

| | iOS 15 to 18 | iOS 26 and later | Android 8 to 16 (API 26 to 36) |
|---|---|---|---|
| `keyPair` | the 4 curves | the 4 curves + `mlkem768`, `mlkem1024`, `mldsa65`, `mldsa87` | the 4 curves |
| `signature` | `ed25519`, `p256`, `secp256k1` | + `mldsa65`, `mldsa87` | `ed25519`, `p256`, `secp256k1` |
| `kem` | `[]` | `mlkem768`, `mlkem1024` | `[]` |
| `deterministicSignature` | `secp256k1` | `secp256k1` | `ed25519`, `secp256k1` |

All other values are the same on every device. A function for something that the capabilities do not name rejects
with `NOT_SUPPORTED`.

## Limits

| Limit | Value |
|---|---|
| Every binary parameter | 8 MiB (`maxDataBytes`) |
| AES key | 32 bytes (AES-256 only) |
| AES-GCM `iv` | 12 to 64 bytes; `tag` 16 bytes |
| AES-CBC `iv` | 16 bytes |
| `pbkdf2` | `iterations` 1 to 10,000,000; `length` 1 to 1024; total work: `iterations` × output blocks at most 10,000,000 (`pbkdf2MaxWork`; a block is 32 bytes of output for SHA-256, 64 for SHA-512); salt bytes hashed: output blocks × salt length at most 64 MiB (`kdfMaxHashedBytes`) |
| `hkdf` | `length` 1 to 255 × hash length (RFC 5869); info bytes hashed: output blocks × info length at most 64 MiB (`kdfMaxHashedBytes`) |
| `scrypt` | `N` a power of 2; with `r = 1`, `N` below 65536 (RFC 7914: `N` is less than 2^(128 × r / 8)); `r` 1 to 64 (`scryptMaxR`); `p` 1 to 16 (`scryptMaxP`); memory: the three buffers of the algorithm together, `128 × r × N + 128 × r × p + 256 × r` bytes, at most 65 MiB (`scryptMaxMemoryBytes`); total work: `N × r × p` at most 4,194,304 (`scryptMaxWork`); salt bytes hashed: 4 × `r` × `p` × salt length at most 64 MiB (`kdfMaxHashedBytes`); `length` 1 to 1024 |
| `argon2id` | `memoryKiB` from 8 × `parallelism` to 65536 (64 MiB); `iterations` 1 to 64; `parallelism` 1 to 16; total work: `iterations × memoryKiB` at most 1,048,576 (`argon2MaxWork`: 16 passes at 64 MiB); `salt` 8 bytes or more; `length` 4 to 1024 |
| ML-DSA `context` | 255 bytes |
| ML-DSA engine | `parameterSet` 44, 65 or 87; `seed` 32 bytes; `secretKey`, `publicKey`: the exact length of the set; `context` 0 to 255 bytes; `data`: 0 to 8 MiB (the message), or the exact digest length of `preHash`, or 64 bytes with `externalMu`. Every length is checked on the text of the parameter before the text is decoded, and again in the engine |

The salt and the info also cost work: PBKDF2 hashes the whole salt once for each block of output, scrypt does the
same for 4 × `r` × `p` blocks (its first step is a PBKDF2 with 128 × `r` × `p` bytes of output), and HKDF hashes
the whole `info` once for each block. A salt or info can be 8 MiB, so the bytes of it that one call hashes are
limited: output blocks × length of the salt / info at most 64 MiB (`kdfMaxHashedBytes`). A salt of 16 to 64 bytes
is 5 orders of magnitude below this limit with every parameter set; the largest salt for the largest scrypt setting
(`r = 64, p = 16`) is 16 KiB, for `r = 8, p = 1` it is 2 MiB.

A call above a limit rejects with `INVALID_INPUT` before any work starts. The work limits are there because a key
derivation call cannot be cancelled and the calls run one at a time: the largest PBKDF2 call is 10,000,000 HMAC
chains, the largest scrypt call is 8 times the work of `N = 65536, r = 8, p = 1`, the largest Argon2id call is 16
passes over 64 MiB.

scrypt: `N = 16384, r = 8` uses 16 MiB; `N = 65536, r = 8` uses 64 MiB for its largest buffer and is the largest
common setting (the limit is 65 MiB so that it fits with the two small buffers). `r` is limited to 64 on both
platforms: BouncyCastle (Android) fails for `r` above 512, the parameter sets in use have `r` of 8 to 32, and with
this limit the two small buffers are at most 147,456 bytes (144 KiB).

Android heap: the buffers of scrypt and Argon2id are Java arrays. The app does not ask for a large heap
(`largeHeap` is not in the manifest), so on a device whose heap limit for an app is below the memory of a call,
the call rejects with `OPERATION_FAILED` (`exceptionClass`: `java.lang.OutOfMemoryError`). The 64 MiB settings ran
on emulators with Android 12, 13, 16 and 17 (scrypt 0.17 to 0.3 s on all four; Argon2id with 3 passes 0.55 s, measured on Android 16); they did not
run on a phone with a small heap. A feature that must work on every phone uses a smaller setting (16 MiB:
`N = 16384, r = 8`, or Argon2id with `memoryKiB: 19456`) or reads `OPERATION_FAILED` as "use the JS code". On iOS
the buffers come from `malloc`; a failure there is `OPERATION_FAILED` with `osStatus` 12 (scrypt) or -22 (Argon2id).

The memory limit of
scrypt and Argon2id keeps a call inside the heap of an Android app. Argon2id `parallelism` is a parameter of the
result only: both platforms compute the lanes one after the other, so more lanes do not make a call faster.

## What does the work

| Primitive | iOS | Android |
|---|---|---|
| SHA-2, HMAC | CryptoKit | Platform provider (`MessageDigest`, `Mac`) |
| AES-GCM | CryptoKit | Platform provider (`Cipher`) |
| AES-CBC | CommonCrypto; the PKCS#7 check is in the module | Platform provider (`Cipher`) |
| PBKDF2 | CommonCrypto | BouncyCastle |
| HKDF | CryptoKit | BouncyCastle |
| scrypt | The Tarsnap reference implementation (`vendor/scrypt`), with PBKDF2 from CommonCrypto | BouncyCastle |
| Argon2id | The Argon2 reference implementation (`vendor/argon2`) | BouncyCastle |
| X25519, Ed25519 | CryptoKit | BouncyCastle |
| P-256 | CryptoKit (keys, key agreement), Security (`SecKey`: sign, verify) | Platform provider (sign, key agreement), BouncyCastle (public key, verify) |
| secp256k1 | libsecp256k1 | BouncyCastle |
| ML-KEM, ML-DSA (`sign`, `verify`, `kem...`) | CryptoKit (iOS 26 and later) | not available |
| ML-DSA engine (`mldsa...`) | mldsa-native (`vendor/mldsa-native`), through `Mldsa.c` | Not in this change (see "ML-DSA") |
| ECDSA signature forms (raw / strict DER) | the module | the module |

Libraries:

| Library | Licence | Where it comes from | Effect on the app |
|---|---|---|---|
| libsecp256k1 (Bitcoin Core) | MIT | Compiled as part of the vendored Tangem SDK pod (`vendor/tangem/ios`); `Secp256k1.m` calls its C API | None: the code was already linked |
| BouncyCastle `bcprov-jdk18on` 1.76 | MIT | Already in the APK through expo-updates; `android/app/build.gradle` now names it as a direct dependency | No new library: pure Java, no native library (16 KB page size not affected). The APK grows by about 128 KiB, because R8 now keeps the BouncyCastle classes that the primitives use. Only the lightweight API is used; no security provider is registered |
| scrypt reference implementation (Colin Percival / Tarsnap) | BSD 2-clause | **New, iOS only.** 3 source files of https://github.com/Tarsnap/scrypt at a fixed commit, unchanged, in `ios/Xaman/Libs/Security/Crypto/vendor/scrypt` | About 300 lines of C in the app binary. No pod, no framework |
| Argon2 reference implementation (PHC winner) | CC0 1.0 or Apache 2.0 | **New, iOS only.** 13 source files of https://github.com/P-H-C/phc-winner-argon2 at a fixed commit, unchanged, in `.../vendor/argon2` | About 3,000 lines of C in the app binary. No pod, no framework |
| mldsa-native (PQCA / Linux Foundation; a fork of the Dilithium reference implementation) | Apache-2.0 or ISC or MIT | **New.** iOS in this change; the Android library is planned with the same files. 35 source files and the licence file of https://github.com/pq-code-package/mldsa-native at the tag `v2.1.0`, unchanged, in `.../vendor/mldsa-native` | About 14,000 lines of C, compiled as one unit (`Mldsa.c`): about 130 KiB of code for the three sets. See "ML-DSA" |

`ios/Xaman/Libs/Security/Crypto/vendor/README.md` has the commits, the licences, the SHA-256 of every vendored file
and the two small headers that were written for the app.

The vendored C code is one compilation unit (`Kdf.c`). Its global functions have short, common names
(`initialize`, `blake2b`, `argon2id_ctx`, ...), and the pods of the app are static libraries, so `KdfSymbols.h`
gives each of them the prefix `xaman_kdf_` (a `#define` before the vendored files are included; the files are not
changed). `scripts/crypto-vectors/check-kdf-symbols.sh` and the XCTest `testVendoredCodeHasPrefixedSymbols` check the
result: with `--object <Kdf.o>` every global symbol of the object must have the prefix or be one of the two entry
functions (a new global function of a vendor update fails the check); for an app binary none of the plain names
can be a global symbol. The script fails when it could not read the file or found no prefixed symbol.

Licence notices: the scrypt code is BSD 2-clause and the Argon2 code is CC0 1.0 / Apache 2.0. The BSD licence asks
for its copyright notice in what is given with the binary; the notices are in `vendor/scrypt/COPYRIGHT` and
`vendor/argon2/LICENSE` in the source, and the app has no screen with open-source notices at this time. Android needs no new code for scrypt and Argon2id.

On Android the ECDSA verification of both curves is done by BouncyCastle and not by the platform provider: a
verification has no secret value, and the answer is then the same on every Android version.

## ML-DSA

FIPS 204 signatures ("Dilithium") for the three parameter sets, on every OS version the app supports, with the
options of the standard chosen by JS for each call. The functions are there so that a key type, an encoding and a
signing rule can come later with an OTA update. Nothing in the app calls them.

**Android is not in this change.** It needs a native library in the app module, and that needs the decision of
the owner (issue 631, question 2). An Android build has no engine: `getCapabilities()` has no `mldsa` value and
the three functions reject with `NOT_SUPPORTED`. The C engine is written for the two platforms (it has no iOS
code), and the text below says "iOS" where a fact is true for iOS only.

| | ML-DSA-44 | ML-DSA-65 | ML-DSA-87 |
|---|---|---|---|
| `parameterSet` | `44` | `65` | `87` |
| `seed` | 32 bytes | 32 | 32 |
| `secretKey` (the expanded key) | 2560 bytes | 4032 | 4896 |
| Public key | 1312 bytes | 1952 | 2592 |
| Signature | 2420 bytes | 3309 | 4627 |

### The calls

- **The key** is `seed` (the 32 bytes of ML-DSA.KeyGen_internal) or `secretKey` (the expanded key, skEncode of
  FIPS 204). Exactly one of the two. The engine checks an expanded key before it uses it (the ranges of s1 and s2;
  t0 and tr against the values calculated again): a key that fails gives `INVALID_KEY`. There is no function that
  gives the expanded key of a seed: keep the seed.
- **What is signed** has three forms. The same form and options must be used for `mldsaVerify`.

  | Form | Parameters | `data` |
  |---|---|---|
  | ML-DSA (algorithms 2 and 3) | `context?` | The message, 0 bytes to 8 MiB |
  | HashML-DSA (algorithms 4 and 5) | `preHash`, `context?` | The **digest** of the message, made by the caller with the hash that `preHash` names, with the exact length of that hash. `digest` makes SHA-256 and SHA-512; the other 10 functions of FIPS 204 are JS work |
  | External mu | `externalMu: true` | The 64-byte message representative mu = SHAKE256(tr \| M', 64), made by the caller. `context` and `preHash` are refused: they are part of M' |

- **`deterministic`**: `true` gives the deterministic variant (the same signature for the same input, on both
  platforms). `false`, the default, gives the hedged variant: the engine asks the platform layer for 32 new
  random bytes of the system generator for each signature (iOS: `SecRandomCopyBytes`). When that fails there is
  no signature (`OPERATION_FAILED`) and no other source. No parameter gives these bytes, and a Release build
  has no native function that takes them.
  **Use the hedged variant unless the ledger rule asks for the deterministic one.** The deterministic variant is
  the weaker choice against fault attacks (a fault in one of two signatures of the same message can give away
  key material) and against some side channels; FIPS 204 names the hedged variant as the default for that
  reason. The deterministic variant is there for known-answer checks and for a rule that needs it.
- **`preHash`** is not a free choice of the app: HashML-DSA and ML-DSA signatures are different signatures, and
  so are two pre-hash functions. The choice must be the rule of the ledger. The engine does not check that
  `data` is a digest of anything: it signs the bytes it gets, under the name of the hash.
- **Each new signature is verified** in the engine, with the public key of the signing key, before it is returned.
  A signature that does not verify gives `OPERATION_FAILED`.
- **`mldsaVerify`** gives `false` for a signature that is not valid, also one of the wrong length. A public key of
  the wrong length, and every other parameter outside its limits, gives `INVALID_INPUT`.

### External mu is a sharp tool

`externalMu: true` signs **any 64 bytes**. The context string, the domain separation of ML-DSA / HashML-DSA and
the link to the public key (tr) are all inside mu, so the engine can check none of them:

- JS must compute mu itself, from data that the user reviewed: mu = SHAKE256(tr | M', 64), with
  tr = SHAKE256(public key, 64) and M' = `00 | context length | context | message` (ML-DSA). Never sign a mu
  that another party gives: that is a signature on a message that nobody saw.
- With external mu the public key is not part of what the engine hashes. A verification with a public key that
  differs in a low bit can then give `true`; that is a property of ML-DSA. A verifier must make tr from the
  public key that it trusts, and must make mu itself.
- Use it only when the ledger rule needs it (for example a message that is too large for one call).

### Parameter names

The three functions refuse a parameter name that the build does not know, and a `null` value, with
`INVALID_INPUT`. A wrong spelling (`contex`, `prehash`) or an option of a later version is then an error, and
not a signature of another form. `getCapabilities().mldsa.version` says which names a build knows:

| `version` | Names |
|---|---|
| 1 | `encoding`, `parameterSet`; `seed`, `secretKey`; `data`, `context`, `preHash`, `externalMu`; `deterministic` (sign); `publicKey`, `signature` (verify) |

A JS update that needs a new option must read the version first: a build with a lower number refuses the call.

### How it is built

- **One engine for both platforms:** `ios/Xaman/Libs/Security/Crypto/Mldsa.c` + `Mldsa.h`. It compiles the
  mldsa-native library three times (one time for each set) as one compilation unit and adds: one entry for each
  operation with the set as a run-time value, the checks of all limits before any buffer is read, the request
  for the random bytes, the verification of each new signature, and the wipe of secrets. iOS compiles the file
  into the app with the per-file flags `-O2` (every configuration: the stack use depends on it) and `-iquote`
  of its directory.
- **Why this library:** it is the implementation of the Post-Quantum Cryptography Alliance (used by AWS-LC, liboqs
  and Mbed TLS), kept up to date with the final FIPS 204, with the three licences above. Its API has every option
  that this module gives to JS (context, pre-hash with the 12 hash functions, external mu, the random bytes as a
  parameter of the "internal" functions, the public key of an expanded key with a check of that key). It builds
  all sets in one compilation unit with every function `static`. Upstream proves memory safety of the C code with
  CBMC and tests for secret-dependent branches and memory access with valgrind on each change.
  Not chosen: the pq-crystals reference implementation (no pre-hash or external mu API, one set per build, two
  commits in the last half year); PQClean (the same code, no longer developed); liboqs, OpenSSL, BoringSSL (a
  whole library for one algorithm); wolfSSL (GPL); CryptoKit (no ML-DSA-44, iOS 26 and later only); BouncyCastle
  on Android (the version in the app has the older round-3 Dilithium; a Java engine would be a second
  implementation without the constant-time property).
- **Portable C only.** The assembly backends of the library are not used: every CPU runs the same C code.
- **Symbols:** the configuration (`MldsaConfig.h`) makes every function and table of the library `static`. The
  6 functions of `Mldsa.h` are the only global symbols of the object. The engine needs one function from the
  platform layer, `XamanMldsaPlatformRandom` (iOS: in `Crypto.m`).
  `scripts/crypto-vectors/check-mldsa-symbols.sh` checks an object or a binary.
- **Threads:** the three functions run on the queue of the long operations (iOS), never on the JS thread, the
  UI thread or the method queue of the module. A call uses up to 200 KiB of stack and no heap memory in the
  engine.

### Secrets

- The engine wipes every buffer that held a secret: the expanded key, the random bytes, and the working buffers of
  the library (which it clears itself). After each call with a secret the engine also clears 192 KiB of stack
  below its own frame, because a compiler can leave copies of values in the frames of the functions it called. The
  host test measures the deepest stack use (125 KiB for ML-DSA-87 on arm64) and fails when it comes within 16 KiB
  of the cleared size; the iOS test `testMldsaStackDepthAndScrub` measures the same in the app (a DEBUG build)
  and prints the margin. The residue check of the host looks for bytes of the seed and of the packed secret key
  after signatures in the three modes (message, pre-hash with context, external mu).
- The iOS layer decodes `seed` and `secretKey` straight into memory that it clears after the call
  (`SecretBytes`), and keeps that memory alive until the engine returns. The **text** of the parameter is a
  string of JS and of the bridge: native code cannot clear it. That is the same for a private key of today.
- Constant time: the library has no secret-dependent branch or memory access by design (see "Why this library"),
  and the engine adds none: its own code touches secrets only with `memcpy` and the wipe. The app does **not**
  measure this. The claim rests on the source of the library and on the compiler; the number of signing attempts
  (the rejection loop of ML-DSA) depends on secret values, as the standard defines it.
- No error text and no log line holds a parameter value.
- **Test functions.** The known-answer cases of the hedged variant give their random bytes, and the key
  generation cases give the expanded key. The functions for that (`...ForTests` in `Mldsa.h`) exist only in a
  build with `XAMAN_MLDSA_TEST_HOOKS`: the host programs and a DEBUG build of the iOS app. `src/common/libs/__tests__/mldsaEngine.test.ts` fails when a source has a test function
  outside those parts or when a build file of the app turns them on; `check-mldsa-symbols.sh --binary` fails when
  a Release binary has them; the XCTest `testMldsaSymbols`, run in the Release configuration, fails when the
  binary has one of the four functions.

### What a JS update must do before it enables a key type

- Run known answers of the final ledger specification on the device (seed to public key is deterministic; use
  `deterministic: true` for a signature) and keep the key type off when one fails.
- Make the 32-byte seed from the root secret (mnemonic, family seed, secret numbers) with a key derivation
  function, never from the classic private key.
- Read `getCapabilities().mldsa`: a build without it has no engine, and `mldsa.version` says which parameter
  names the build knows.
- Compute mu in JS when the rule needs external mu, and choose `preHash` and `deterministic` by the rule of the
  ledger, not by convenience.

## Tests

| Test | Where | What |
|---|---|---|
| Known-answer vectors | `scripts/crypto-vectors/` ([README](../scripts/crypto-vectors/README.md)) | 4,050 cases from Wycheproof, the RFCs, NIST documents and the Argon2 reference implementation |
| iOS | `ios/XamanTests/CryptoPrimitivesTest.swift` | The vectors, round trips with new keys, refusals, error facts, capabilities, signature forms |
| Android (JVM) | `android/app/src/test/java/libs/security/crypto/CryptoPrimitivesTest.java` | The same |
| Vector files against Node | `src/common/libs/__tests__/cryptoVectors.test.ts` | The expected values agree with OpenSSL |
| JS layer | `src/common/libs/__tests__/cryptoPrimitives.test.ts` | Parameters, results, error mapping, not imported by the app |
| iOS against Android | `scripts/crypto-vectors/compare-outcomes.js` | The same outcome (result or error value) for every vector case |
| iOS and Android, new keys | `testArtifactsOfTheOtherPlatform` / `artifactsOfTheOtherPlatform` | Each platform writes new signatures, ciphertexts and key agreements to a file; the other platform must accept them |
| ML-DSA engine, all official cases | `scripts/crypto-vectors/mldsa-host/run.sh` | The C code of the engine, built for the host: 1,335 NIST ACVP cases and 1,138 Wycheproof cases. They run through the object as an app build compiles it (no test functions: 1,927 results compared, 546 hedged signatures verified) and through a build with the test functions (all 2,473 compared), each also with ASan + UBSan. Then: the failure of the random source, a fuzz of the inputs with ASan + UBSan, stack depth and residue, symbols, the vendored files against a new clone of the library, times |
| ML-DSA engine in the iOS app | `testMldsa...` in `CryptoPrimitivesTest.swift` | `vectors-mldsa.json` (491 of those cases, exact numbers), round trips of every option, refusals, unknown names, capabilities, the engine against CryptoKit (iOS 26 and later), the stack margin, artifacts for another platform. The tests also run in the Release configuration (`-configuration Release ENABLE_TESTABILITY=YES`): the parts that need a test function are inside `#if DEBUG`, and that run checks that the binary has no test function |
| ML-DSA engine, files | `src/common/libs/__tests__/mldsaEngine.test.ts` | The SHA-256 and the exact numbers of cases of the vector file; the vendored files are the ones of the hash list; no test function can reach a shipped build |

The Android JVM tests run AES, HMAC, SHA-2 and the P-256 private-key operations on the providers of the desktop
JVM. The providers of Android are checked by a run of the same vector files through the native module in a Release
build on a device or emulator.
