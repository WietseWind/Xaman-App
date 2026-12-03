#!/bin/bash
# Proves that the vendored mldsa-native files (ios/Xaman/Libs/Security/Crypto/vendor/mldsa-native) are byte for
# byte the files of the upstream commit that vendor/README.md names, against a REAL checkout of the library.
#
#   check-mldsa-vendor.sh <clone of https://github.com/pq-code-package/mldsa-native>
#
# Checked: the clone has the commit; every vendored file is the file of that commit (git show, SHA-256);
# the hash list of vendor/README.md names exactly the vendored files, with their hashes.
# Exit 0: identical. Exit 1: a difference. Exit 2: the check could not be done.
set -u
CLONE="${1:-}"
[ -n "$CLONE" ] && [ -d "$CLONE/.git" ] || { echo "usage: check-mldsa-vendor.sh <clone of mldsa-native>"; exit 2; }
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VENDOR="$ROOT/ios/Xaman/Libs/Security/Crypto/vendor"
README="$VENDOR/README.md"
COMMIT="$(sed -n 's/.*pq-code-package\/mldsa-native, commit `\([0-9a-f]\{40\}\)`.*/\1/p' "$README" | head -1)"
[ -n "$COMMIT" ] || { echo "no mldsa-native commit in $README"; exit 2; }
git -C "$CLONE" cat-file -e "$COMMIT^{commit}" 2>/dev/null || { echo "the clone does not have the commit $COMMIT"; exit 2; }
FILES="$(cd "$VENDOR" && find mldsa-native -type f | LC_ALL=C sort)"
COUNT=$(echo "$FILES" | grep -c .)
[ "$COUNT" -ge 30 ] || { echo "only $COUNT vendored files found: not the vendor directory?"; exit 2; }
FOUND=0
for FILE in $FILES; do
    LOCAL="$(shasum -a 256 "$VENDOR/$FILE" | awk '{print $1}')"
    UPSTREAM="$(git -C "$CLONE" show "$COMMIT:${FILE#mldsa-native/}" 2>/dev/null | shasum -a 256 | awk '{print $1}')"
    git -C "$CLONE" cat-file -e "$COMMIT:${FILE#mldsa-native/}" 2>/dev/null || { echo "not in the upstream commit: $FILE"; FOUND=1; continue; }
    [ "$LOCAL" = "$UPSTREAM" ] || { echo "differs from upstream: $FILE"; FOUND=1; }
    grep -q "^$LOCAL  $FILE\$" "$README" || { echo "not in the hash list of README.md (or another hash): $FILE"; FOUND=1; }
done
LISTED=$(grep -c '^[0-9a-f]\{64\}  mldsa-native/' "$README")
[ "$LISTED" -eq "$COUNT" ] || { echo "README.md lists $LISTED files, the directory has $COUNT"; FOUND=1; }
echo "mldsa-native $COMMIT: $COUNT vendored files compared with the clone and with the hash list of README.md"
exit $FOUND
