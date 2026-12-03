# Known-answer vectors of the crypto primitives

Test data for the native crypto primitives ([docs/crypto-module.md](../../docs/crypto-module.md)). Nothing in this
directory is part of the app.

| File | Content |
|---|---|
| `vectors.json` | 3,948 cases: AES-256-GCM / CBC, SHA-2, HMAC, HKDF, PBKDF2, scrypt, Argon2id, X25519, Ed25519, P-256, secp256k1 |
| `vectors-pq.json` | 102 cases: ML-KEM-768 / 1024 and ML-DSA-65 / 87 (a sample of the Wycheproof files, which are several MB each) |
| `build-vectors.js` | Makes the two files from the Wycheproof files and the hand-written RFC / NIST cases |
| `compare-outcomes.js` | Compares the outcome files of an iOS run and an Android run |
| `vectors-mldsa.json` | 491 cases of the ML-DSA engine (`mldsaPublicKey`, `mldsaSign`, `mldsaVerify`): a fixed sample of the NIST ACVP and Wycheproof cases. See "ML-DSA" |
| `build-mldsa-vectors.js` | Makes `vectors-mldsa.json`, and the file with ALL cases for the host program |
| `mldsa-host/` | The host proof of the ML-DSA engine: `run.sh` (all steps), `kat.c` (all cases, the failure of the random source), `fuzz.c`, `stack.c` (stack depth, residue, times) |
| `check-mldsa-vendor.sh` | Compares the vendored mldsa-native files with a real clone of the library |
| `check-mldsa-symbols.sh` | Checks the global symbols of the engine in an object, and that a binary has no test function of it |
| `check-kdf-symbols.sh` | Checks that an iOS binary has no global symbol of the vendored scrypt / Argon2 code without the prefix `xaman_kdf_` |

## Who reads the files

| Reader | What it proves |
|---|---|
| `ios/XamanTests/CryptoPrimitivesTest.swift` | The iOS native code gives the expected result for every case |
| `android/app/src/test/java/libs/security/crypto/CryptoPrimitivesTest.java` | The Android native code gives the expected result for every case |
| `src/common/libs/__tests__/cryptoVectors.test.ts` | The expected values agree with a third implementation (Node / OpenSSL) |
| `compare-outcomes.js` | iOS and Android give the same result, or the same error value, for the same input |

## Format

```json
{ "schema": 1, "groups": [ { "source": "...", "op": "aesDecrypt", "common": { "mode": "gcm" }, "cases": [
  { "id": "aes_gcm_test#1", "p": { "key": "...", "iv": "..." }, "x": "valid", "r": "...", "n": "note" } ] } ] }
```

The call is `op(common + p)`, all binary values in lower case hex.

| `x` | Meaning |
|---|---|
| `valid` | The call succeeds and gives `r` (`verify`: `true`) |
| `invalid` | The call fails with an error (`verify`: `false` or an error). The error is never `OPERATION_FAILED`; with `e` in the case, it is that value (the key derivation cases: `INVALID_INPUT`) |
| `either` | Both are accepted (Wycheproof "acceptable"); a result must be `r` |

`n` is set when the expectation is a rule of this module and not of the algorithm (IV length limits, low S for
secp256k1, no compressed P-256 point, no empty password, the all-zero X25519 output, Ed25519 public keys of small
order). `det: true` + `pub` on a
`sign` case: a platform with randomized signatures checks its own signature with `verify` against `pub`.

## Sources

| Source | Licence | Used for |
|---|---|---|
| [C2SP/wycheproof](https://github.com/C2SP/wycheproof) `testvectors_v1`, commit `c0cfeee0654850a5f407628a00381e6e685227cd` | Apache-2.0 | All groups with a source that starts with `wycheproof` |
| RFC 4231, 5869, 6979 (A.2.5), 7748, 7914, 8032, 9106 (5.3) | IETF Trust (code components: Revised BSD) | The groups named after the RFC |
| Argon2 reference implementation, `src/test.c` (commit `f57e61e1`) | CC0 1.0 / Apache 2.0 | 7 Argon2id values; `build-vectors.js` also checks them against the Argon2 of Node 24 |
| Node 24 (`crypto.scryptSync`, `crypto.argon2Sync`, `crypto.pbkdf2Sync`: OpenSSL) | MIT (Node) | The cases at a limit of the module and the cases that no published vector has: scrypt with `r = 1`, `r = 64`, the memory and work limits and an empty salt; PBKDF2 with an empty salt; Argon2id with output lengths 4, 64, 65, 96, 128, 1023, 1024. `build-vectors.js` needs Node 24 for the Argon2id cases |
| FIPS 180-4, NIST SP 800-38A (F.2.5 / F.2.6), the GCM specification (test case 16) | Public domain (US government work) | The groups named after the document |
| `elliptic` 6.x (the library under `ripple-keypairs`, through `xrpl-accountlib`) | MIT | secp256k1: deterministic signatures (RFC 6979, low S), public keys and ECDH of 5 fixed keys |

The secp256k1 signature cases sign the first 32 bytes of SHA-512 of a message: the digest of an XRPL transaction.

## Make the files again

```sh
git clone https://github.com/C2SP/wycheproof /tmp/wycheproof
git -C /tmp/wycheproof checkout c0cfeee0654850a5f407628a00381e6e685227cd
node scripts/crypto-vectors/build-vectors.js /tmp/wycheproof/testvectors_v1
```

The script stops when a hand-written value does not match Node's crypto module. A new Wycheproof commit can change
the number of cases: the three tests above then show what changed.

## Compare iOS and Android

```sh
# iOS: writes ios/build/crypto-outcomes/ios.txt (or the file in TEST_RUNNER_XAMAN_CRYPTO_OUTCOMES)
xcodebuild test -workspace ios/Xaman.xcworkspace -scheme Xaman -destination "platform=iOS Simulator,id=<id>" \
  -only-testing:XamanTests/CryptoPrimitivesTest
# Android: writes android/app/build/crypto-outcomes/android.txt (or the file in XAMAN_CRYPTO_OUTCOMES)
(cd android && ./gradlew :app:testDebugUnitTest --tests 'libs.security.crypto.*')
node scripts/crypto-vectors/compare-outcomes.js ios/build/crypto-outcomes/ios.txt android/app/build/crypto-outcomes/android.txt
```

The same two test runs also exchange new keys: each one writes `artifacts-<platform>.json` next to its outcome file
(signatures, ciphertexts and key agreements of keys made in that run) and checks the file of the other platform when
it is there. Run iOS, then Android, then iOS again: `peer-check-ios.txt` and `peer-check-android.txt` say how many
artifacts of the other platform were accepted.

## ML-DSA

The engine is one C file for iOS and Android (`ios/Xaman/Libs/Security/Crypto/Mldsa.c`), so its main proof runs on
the host:

```sh
scripts/crypto-vectors/mldsa-host/run.sh        # needs clang, git, curl, Node 24.7 or later
```

| Source | Licence | Cases |
|---|---|---|
| [usnistgov/ACVP-Server](https://github.com/usnistgov/ACVP-Server) `gen-val/json-files`, commit `975de31eb83d87039ec88934fdc47d8c312b892d` (v1.1.0.43): `ML-DSA-keyGen-FIPS204`, `ML-DSA-sigGen-FIPS204`, `ML-DSA-sigGen-FIPS204-tr1`, `ML-DSA-sigVer-FIPS204` | NIST software (public domain in the United States) | 1,335: key generation 75, signature generation 1,080 (deterministic and with given random bytes; seed and expanded key; ML-DSA with context, HashML-DSA with the 12 hash functions, external mu, the internal interface), verification 180 |
| [C2SP/wycheproof](https://github.com/C2SP/wycheproof) `testvectors_v1`, commit `c0cfeee0654850a5f407628a00381e6e685227cd`: `mldsa_{44,65,87}_{verify,sign_seed,sign_noseed}_test.json` | Apache-2.0 | 1,138: signatures at the limits of the rejection loop, wrong hint encodings, values out of range, wrong lengths, keys that are not valid |

`run.sh` downloads the 17 files (the SHA-256 of each is in the script), and `build-mldsa-vectors.js` checks them
against a third implementation before it writes a case: OpenSSL 3.5 in Node 24 gives the public key of every key
generation seed and the answer of every verification case of plain ML-DSA (751 checks).

What the files hold:

- `--host-cases <file>`: all 2,473 cases, one line each, for `mldsa-host/kat.c`. About 30 MB, not in the repository.
- `vectors-mldsa.json`: the sample for the platform tests (3.2 MB): all 75 key generation cases; 6 cases of each
  ACVP signature generation group with a seed key and 1 of each group with an expanded key; 6 of each ACVP
  verification group; the first 2 Wycheproof cases of each flag for each set and file. `run.sh` fails when the file
  in the repository is not the output of the script.

Format: as above, with these additions. `rh` is the SHA-256 of the expected signature (a signature has up to 4627
bytes). `rnd` (a hedged case): the random bytes of the case; a test build signs with them through the test function
of the engine and compares `rh`; a Release build cannot, and checks its own signature with `mldsaVerify`. `skh`
(key generation): the SHA-256 of the expanded secret key, checked with the test function of a test build. `sk`
(the first key generation case of each set): the expanded secret key itself, so that a build without the test
functions has a seed with its expanded key.

Two ACVP forms are not parameters of this module and are converted by the script: the "internal" interface with a
message (no prefix) becomes an external-mu case with mu = SHAKE256(tr | message, 64), and a pre-hash case gets the
digest of its message as `data`.

The numbers of cases are exact, not floors: the script stops when the input gives another number than 2,473
cases in total (1,335 + 1,138) or 491 in the file (75 + 270 + 146); `kat.c` gets 2,473 from `run.sh` and fails
on another number; the iOS test compares the number of each set, operation and option; `mldsaEngine.test.ts`
has the SHA-256 of `vectors-mldsa.json`. A new input commit or a new sample must change these numbers on purpose.

`kat.c` runs two times in `run.sh`: linked with the object of the engine as an app build compiles it (no test
functions; the hedged cases cannot give their random bytes, so the engine's own signature is verified), and
with the test functions (every case compared).
