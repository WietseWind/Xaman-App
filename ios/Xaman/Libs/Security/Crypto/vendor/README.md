# Vendored implementations

iOS has no system implementation of scrypt or Argon2. `../Kdf.c` compiles the two reference implementations in this
directory as one compilation unit and gives the app two functions (`../Kdf.h`): `XamanScrypt` and `XamanArgon2id`.
Android does not use this code: it has both functions in BouncyCastle.

The upstream files are **byte for byte** the files of the commits below (the SHA-256 list at the end). They are
not members of the Xcode target: only `Kdf.c` is, and it includes them. Do not edit them; to update, replace the
files, update this list and run the tests (`CryptoPrimitivesTest`: RFC 7914, RFC 9106 and the reference values).

## scrypt

| | |
|---|---|
| Origin | https://github.com/Tarsnap/scrypt, commit `cbdef576b8d4640e86b208fa3f063d4ec449110a` |
| Licence | BSD 2-clause (`scrypt/COPYRIGHT`, and the header of each file) |
| Upstream files | `crypto_scrypt-ref.c` (from `lib/crypto/`: the portable reference implementation), `crypto_scrypt.h` (from `lib-platform/crypto/`), `sysendian.h` (from `libcperciva/util/`), `COPYRIGHT` |
| Written for Xaman (NOT upstream) | `sha256.h`: only the declaration of `PBKDF2_SHA256` (static), which `Kdf.c` implements with CommonCrypto (the distribution has its own SHA-256 code for it, not taken). `insecure_memzero.h`: `memset_s` (the distribution uses a volatile function pointer in a `.c` file, not taken). |

## Argon2

| | |
|---|---|
| Origin | https://github.com/P-H-C/phc-winner-argon2, commit `f57e61e19229e23c4445b85494dbf7c07de721cb` |
| Licence | CC0 1.0 Universal or Apache 2.0, at the user's option (`argon2/LICENSE`, and the header of each file) |
| Upstream files | `include/argon2.h`, `src/argon2.c`, `src/core.c`, `src/core.h`, `src/ref.c` (the portable reference; not `opt.c`), `src/encoding.c`, `src/encoding.h`, `src/thread.c`, `src/thread.h`, `src/blake2/*` (without `blamka-round-opt.h`), `LICENSE` |
| Build | `Kdf.c` defines `ARGON2_NO_THREADS` (the lanes are computed one after the other: the same result) and is compiled with `-I vendor/argon2/include` (a per-file flag in the project file), because the sources include `argon2.h` by name. |
| Used | `argon2id_ctx` only (Argon2id, version 1.3) |

## mldsa-native (ML-DSA, FIPS 204)

`../Mldsa.c` compiles the library as one compilation unit, three times (ML-DSA-44, 65, 87), and gives the app the
functions of `../Mldsa.h`. The file has no iOS code: it is written to be the source of an Android library too
(docs/crypto-module.md, "ML-DSA").

| | |
|---|---|
| Origin | https://github.com/pq-code-package/mldsa-native, commit `c9999d77599a9f0f0281ad745ad59a83f177b22c` (the tag `v2.1.0`, 2026-11-25) |
| Licence | Apache-2.0 or ISC or MIT, at the user's option (`mldsa-native/LICENSE`, and the SPDX line of each file) |
| Upstream files | `LICENSE`; `mldsa/mldsa_native.c` (the single compilation unit), `mldsa/mldsa_native.h`; all files of `mldsa/src/` and `mldsa/src/fips202/` (35 source files + `LICENSE` = 36 files). Not taken: the native backends (`mldsa/src/native`, `mldsa/src/fips202/native`: assembly for AArch64, x86_64, RISC-V, Armv8.1-M), `mldsa/mldsa_native_asm.S`, and `mldsa/mldsa_native_config.h` (the default configuration) |
| Written for Xaman (NOT upstream) | `../MldsaConfig.h` (the configuration: three sets in one unit, every function `static`, no randomized API, portable C only), `../Mldsa.c`, `../Mldsa.h` |
| Build | Per-file flags of `Mldsa.c` in the Xcode project: `-O2` in every configuration (the stack use of the engine depends on the optimization level, and its stack scrub is sized for `-O2`: do not remove the flag without a new measurement with `scripts/crypto-vectors/mldsa-host/run.sh`), and `-iquote` of the directory of `Mldsa.c` (the library includes `MldsaConfig.h` by name) |
| Used | `keypair_internal`, `pk_from_sk`, `signature_internal`, `signature_pre_hash_internal`, `prepare_domain_separation_prefix`, `verify`, `verify_pre_hash_internal`, `verify_extmu` of each set |
| Check | `scripts/crypto-vectors/check-mldsa-vendor.sh <clone>` checks that the tag points at the commit, and compares every vendored file with the commit in a real clone and with the list below; `scripts/crypto-vectors/mldsa-host/run.sh` makes the clone and runs it |
| Needs from the app | One function of the platform layer: `XamanMldsaPlatformRandom` (iOS: `../Crypto.m`, `SecRandomCopyBytes`) |

To update: replace the files with the ones of the new commit, update the commit above and the list below, run
`scripts/crypto-vectors/mldsa-host/run.sh` and the tests of the two platforms. Do not edit the files.

## SHA-256 of the upstream files

```
ac36638bcfcedb75441a5daeeaf4ef75b565911712583c272830e9fa7fddb590  argon2/LICENSE
25ed629feca91ca9d361441160c6fbc10318bb0fb3757555b418ed47b705b35b  argon2/include/argon2.h
b1289ec7134e8502e9113396fdac89402bf2575ee1b35e33fb7410f2fb63bb6d  argon2/src/argon2.c
ec9884fe834c30eb362f0cef3432a43a5c496b0d6d1d637a5a590a45bec4d79c  argon2/src/blake2/blake2-impl.h
196cd9adf0660474ea04cb686c122f3ca8c758445c5ff0806f438e6412ac8423  argon2/src/blake2/blake2.h
7eb2f3faac14c532fb75f645f518686f3ef0db4c7b9849a1ffc73d262b596281  argon2/src/blake2/blake2b.c
8d5fc886bbc0b55af10ac6f1e9a5995a4e8d4abace46642fb1832c84d38c3007  argon2/src/blake2/blamka-round-ref.h
d6ddc9e28c51d2c3b0d542c0c4678c4d9d788da048e4f557166030d0ef62618b  argon2/src/core.c
32f6ab8c0c313d9336d2731a001426b68d246bba5b362fabeaf593c333da7d37  argon2/src/core.h
7b9a0c019abc6fca7e6e0a9abd2f7b22a885f8831827cfbd4bfd4502dd9f7806  argon2/src/encoding.c
a4e0681ef4b0eb229a35760b603b7a32e9019cfe98c31732f747f087e5e39828  argon2/src/encoding.h
9ac347fd8dc737af69bbb93d56ac8b4ab5488152f606880c8d7fc4592e207647  argon2/src/ref.c
af2ab481fcf5ef00f1b2deb346bda3642797b417fc0ed98bfb7ae80e716f90d1  argon2/src/thread.c
650e713fb584de2e6aeb307e64228f95cef733ea667faa0bb111960aaace30ef  argon2/src/thread.h
35cae11c2152ded714d8833663746a6b3a5472b24d64bc9dea83af1bcfc33dee  scrypt/COPYRIGHT
6ae283580ec9b1d574929bbc74805ba580667b4b01bf0fa52617b449a0f99722  scrypt/crypto_scrypt-ref.c
b1179b31600c277a3bf600ed801d41ba3437d55d7076053e09bbacc44200a3f2  scrypt/crypto_scrypt.h
c4842afadff3e5bae1c8e8e0af8cc1c0e54d70ccf197da44b9c5652576b814b8  scrypt/sysendian.h
22f7173776d0a36d3f13ec1f45d51e0502e67d17e384bddf39690d833974ff93  mldsa-native/LICENSE
4068b5075214d7a38e5c35571029c3f8b5a97b966feb7928db459807c944db3b  mldsa-native/mldsa/mldsa_native.c
de1695f253c4ebfc662c05a569853e9ee0da981796fcae6503fe118855be50f1  mldsa-native/mldsa/mldsa_native.h
489dd378c2931ec2218476afcfc43c90446d6b9ad685138df6392d699dfb4c11  mldsa-native/mldsa/src/capability.h
1f0054f5ed70d0b2251f1c141c680fe8453f1d70e694304ba6890bf7d5205327  mldsa-native/mldsa/src/cbmc.h
0cd798cbd506d8e4ccc13ce554ecbcb2fd0ef8f58cd53337bff5bfe95390c317  mldsa-native/mldsa/src/common.h
f5666ecd1268e1c9dd79fb80edc1e77231014375f1332e0aa25cb06f045cce73  mldsa-native/mldsa/src/context.h
5d5641f89ee92f8d33f4489b7746ca20d4226cf6ecfcc9895bf644d4bc8871e5  mldsa-native/mldsa/src/ct.c
706be081c657b742247b25588b6eb75f399f73b84b33ef20179ceeb721731078  mldsa-native/mldsa/src/ct.h
c115888faf009aecaca3de0b3b726a9e410bb122d87f849836e48cde6f824d0e  mldsa-native/mldsa/src/debug.c
4effd0eef9b63bdf434369b69ec5d14293ad7d22031b4f5ba237c69ce2fda383  mldsa-native/mldsa/src/debug.h
b8984253addafa72a0a127abbc80007509a36f23e63472d3ca54bed1d6e08d85  mldsa-native/mldsa/src/fips202/fips202.c
e8eee02469e0fce1c1fef90b1ba60223875bf3492ec10368ccba687409a09180  mldsa-native/mldsa/src/fips202/fips202.h
9c3f07deeee40277df068a7a6e28b57df7ea7fc9efefc400c6279f3781620f82  mldsa-native/mldsa/src/fips202/fips202x4.c
dc0a3bb0664ea664147df7f4ada4354114627f0fdbbe72981216c59387071a13  mldsa-native/mldsa/src/fips202/fips202x4.h
52b5134e53054d0e4dda93a48471d2d72cffc4b048f918450ac63b613e736328  mldsa-native/mldsa/src/fips202/keccakf1600.c
0b8b54a10be173d712d29ac806acb73924b38b4d06c68d35b1dde06a08ed005c  mldsa-native/mldsa/src/fips202/keccakf1600.h
4c8bc6ab86d18aca4a3a7449c5888e9e61cfe73c4cece48658ab9adcb7ee73e6  mldsa-native/mldsa/src/packing.c
85975730fb38c9addb54ccc2a4c20819841775882714eff77cfae6d862d01937  mldsa-native/mldsa/src/packing.h
49dfc527f3690ac2d8194b0ac5f1bfe7b84883e5e5f4a8296c853146a99f74e8  mldsa-native/mldsa/src/params.h
7359b764be9e4110cf03da46c9a0ee32f9db2a11aa31945cee7f5dafed74e66c  mldsa-native/mldsa/src/poly.c
f7fa1acaffdc900e7890f76ff7dde6d94d049500c59795f69a9a51f9db40bda9  mldsa-native/mldsa/src/poly.h
553018310128b9991cfb3762185dac345b952d2c2df474b8784a84dd1940dda0  mldsa-native/mldsa/src/poly_kl.c
d1a9b1c2fcfced59a3c9c0648d9bc5836af3db51eb4527408ea6bacf4104c3ba  mldsa-native/mldsa/src/poly_kl.h
76e5cdc70d90cd01f89452b271fb79e584e48c6cfa9dd508a714dfc88813cd96  mldsa-native/mldsa/src/polyvec.c
0846e06b9136a556b112c67fba01fc4a54f21b408906fdc53e49144b450ea7e6  mldsa-native/mldsa/src/polyvec.h
899c813ab95aad3b16d3fdbc27e4fc6f8fca96b88e0c1bc037aa383455fb47d7  mldsa-native/mldsa/src/polyvec_lazy.c
6a8f115a0eff704290cfa41356af3778d2f74068d86be92b3837c6a96babc0e0  mldsa-native/mldsa/src/polyvec_lazy.h
b8ccb9a34818d8e1cd0cfea9b24829ab9949cb88c20ed0648459c5c7d36aa492  mldsa-native/mldsa/src/randombytes.h
f6ecb9f47d4038990b3d57e721e1f9f17fa9f3606cbb49cfa51f5620b7713008  mldsa-native/mldsa/src/reduce.h
2fc8dd6f1ce513104287255e35a6087b2d17d2d8a9327eb1791e874c86f5a206  mldsa-native/mldsa/src/rounding.h
c8074008df2444faf19ffb2760c61e5345a8cf29632b006738b9f1d96906c313  mldsa-native/mldsa/src/sign.c
68275d4b8e0098329041db214d14112f126466c71dc7ecc4695cdd274c9b3185  mldsa-native/mldsa/src/sign.h
4ed2df211b960a747e29aec04055100470def1ae8c481feb203c27fbc61a0b70  mldsa-native/mldsa/src/symmetric.h
ff71471faba571ddc4fba29231b09011e351fd03d4a2131ec76bbfe9afd9e28a  mldsa-native/mldsa/src/sys.h
f27b371b78b05875d22e9b98f541f265c5f9358c3ece72dc91137114556d45ee  mldsa-native/mldsa/src/zetas.inc
```
