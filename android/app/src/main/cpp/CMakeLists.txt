# The native library of the app module: libxamancrypto.so (docs/crypto-module.md, "UOV").
#
# It holds the UOV engine and the SHAKE functions of the crypto primitives. The C source is the one that the
# iOS app compiles (ios/Xaman/Libs/Security/Crypto/Uov.c + vendor/pqov): one copy for the two platforms.
# xaman_crypto_jni.c is the JNI layer for libs.security.crypto.Uov.

cmake_minimum_required(VERSION 3.13)
project(xamancrypto C)

get_filename_component(XAMAN_CRYPTO_DIR
    "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../ios/Xaman/Libs/Security/Crypto" ABSOLUTE)

add_library(xamancrypto SHARED
    xaman_crypto_jni.c
    "${XAMAN_CRYPTO_DIR}/Uov.c")

target_include_directories(xamancrypto PRIVATE
    "${XAMAN_CRYPTO_DIR}"
    "${XAMAN_CRYPTO_DIR}/vendor/pqov/src"
    "${XAMAN_CRYPTO_DIR}/vendor/pqov/src/ref"
    "${XAMAN_CRYPTO_DIR}/vendor/pqov/src/amd64"
    "${XAMAN_CRYPTO_DIR}/vendor/pqov/utils")

# -O2 for every build type: a Debug build of the app must not have a slow engine.
# -fwrapv: one shift in the vendored AES key schedule goes into the sign bit of an int (vendor/README.md).
# Only the JNI functions are visible from outside the library.
target_compile_options(xamancrypto PRIVATE -O2 -fwrapv -fvisibility=hidden -Wall -Wextra)

# 16 KB pages (the default of NDK 28; stated here so that an older NDK gives the same result).
target_link_options(xamancrypto PRIVATE -Wl,-z,max-page-size=16384)
