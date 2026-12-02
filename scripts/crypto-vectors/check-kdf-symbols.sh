#!/bin/bash
# Checks that a binary (the app executable, or Kdf.o) has no global symbol of the vendored key derivation code
# without the prefix xaman_kdf_ (ios/Xaman/Libs/Security/Crypto/KdfSymbols.h).
#   scripts/crypto-vectors/check-kdf-symbols.sh <path to Xaman.app/Xaman or to Kdf.o>
# Exit 0: none found. Exit 1: the names that were found are printed.
set -u
BINARY="${1:?usage: check-kdf-symbols.sh <binary>}"
HEADER="$(cd "$(dirname "$0")/../.." && pwd)/ios/Xaman/Libs/Security/Crypto/KdfSymbols.h"
NAMES="$(sed -n 's/^#define \([A-Za-z0-9_]*\) *xaman_kdf_.*/\1/p' "$HEADER") PBKDF2_SHA256"
[ "$(echo $NAMES | wc -w)" -gt 40 ] || { echo "could not read the names from $HEADER"; exit 2; }
GLOBALS="$(nm -gU "$BINARY" 2>/dev/null | awk '{print $NF}' | sed 's/^_//')"
FOUND=0
for NAME in $NAMES; do
  if echo "$GLOBALS" | grep -qx "$NAME"; then echo "global symbol without the prefix: $NAME"; FOUND=1; fi
done
PREFIXED=$(echo "$GLOBALS" | grep -c '^xaman_kdf_')
echo "checked $(echo $NAMES | wc -w | tr -d ' ') names; global symbols with the prefix xaman_kdf_: $PREFIXED"
exit $FOUND
