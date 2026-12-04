#!/usr/bin/env bash
# The step of the pre-commit hook for the Open Source Licenses list (issue 645). scripts/pre-commit.sh calls it.
#
# The list is what the generator gives: a dependency does not come in without its notice. A failure names what
# to run. It takes less than a second and needs only node_modules.
#
#   - No node_modules in this checkout (a linked worktree uses the hook of the main checkout): nothing to check
#     with. The step says so and passes. The unit test scripts/__tests__/ossLicenses.test.js and the strict check
#     of the store build are the gates that always run.
#   - The check reads the files of the folder, and a commit takes the staged files. So the two files that the
#     generator makes must be staged as they are in the folder: else the check passes and the commit goes in
#     without them.
cd "$(git rev-parse --show-toplevel)" || exit 1

FILES="src/screens/Settings/OpenSourceLicenses/licenses.json scripts/oss-licenses/state.json"

if [ ! -d node_modules ]; then
    echo "Open Source Licenses check skipped: no node_modules in this checkout"
    exit 0
fi

# shellcheck disable=SC2086
notStaged=$(git diff --name-only -- $FILES)
if [ -n "$notStaged" ]; then
    echo "ERROR: the Open Source Licenses list was made again and is not staged:"
    echo "$notStaged"
    echo "Run: git add $FILES"
    exit 1
fi

if command -v bun >/dev/null 2>&1; then
    RUN=(bun)
else
    RUN=(node)
fi

if ! licensesError=$("${RUN[@]}" scripts/oss-licenses.js check 2>&1); then
    echo "ERROR: Check the Open Source Licenses list (scripts/oss-licenses.js)."
    echo "$licensesError"
    exit 1
fi
