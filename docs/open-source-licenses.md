# Open Source Licenses (Settings)

Settings > Open Source Licenses shows every open source component in the app with its copyright lines and its
licence text (issue 645). The list is a data file that a script makes. Nobody edits it by hand.

| File | What |
|---|---|
| `src/screens/Settings/OpenSourceLicenses/licenses.json` | The data the screen reads (made by the script) |
| `scripts/oss-licenses.js`, `scripts/oss-licenses/*.js` | The generator and the check |
| `scripts/oss-licenses/state.json` | What the generator found, and marks of its inputs (made by the script) |
| `scripts/oss-licenses/manual.json` | Hand-kept: vendored code, prebuilt binaries, fonts, data, icons, and a text for a component that ships without one |
| `scripts/oss-licenses/texts/` | The licence texts that `manual.json` names; `SOURCES.md` says where each comes from |

## Where the list comes from

| Source | Input | Needs |
|---|---|---|
| npm packages | The packages that Metro puts in the iOS and the Android bundle (read from the source maps), with the licence files in `node_modules` | `node_modules` |
| iOS pods | `ios/Podfile.lock`, the licence files in `ios/Pods` and in the packages of the local pods | `ios/Pods` |
| Android libraries | The release runtime classpath (`classpath.init.gradle`), the POM files, the licence files inside each jar / aar, and the notices inside the Google libraries | Gradle, Android SDK |
| Hand-kept | `manual.json` | nothing |

Build and test tools are not in the list: an npm package is in it only when it is in a bundle, an Android
library only when it is on the release runtime classpath.

Font files have no lock file: the check looks for every font file in `ios/Xaman` and `android/app/src/main`.
Each one must be a font of a component of `manual.json` (`fonts`) or be under `notListed`.

A component under `notListed` in `manual.json` ships and is not shown (not open source: used under its own
terms). The check knows it. The open source notices inside such a library are shown.

## When a dependency changes

The pre-commit hook and the unit test `scripts/__tests__/ossLicenses.test.js` run

    node scripts/oss-licenses.js check

It fails when a lock file, a Gradle file, a patch or the set of imported packages changed and the list was not
made again, when a component has no licence text, when the committed files are not what the generator gives, and
when `manual.json` names something that is gone. The message says what to run:

    node scripts/oss-licenses.js generate                 # all sources: needs node_modules, ios/Pods, Gradle
    node scripts/oss-licenses.js generate --only js       # only the npm part (makes two Metro bundles)
    node scripts/oss-licenses.js check --strict           # makes all sources again and compares
    node scripts/oss-licenses.js report                   # numbers and lists for a pull request

When the generator says that a component has no licence text: find the licence file of that version at its
source, put it in `scripts/oss-licenses/texts/upstream/`, name it in `manual.json` with the reason, and add a
line to `texts/SOURCES.md`. Do not write a text from memory. When there is no text at any place, say so in a
note (`texts/notes/`).

Run `check --strict` before a store build: it is the only check that makes the Metro, pod and Gradle parts again.

## The screen

`OpenSourceLicensesView.tsx` is one virtual list. An entry is one row; each paragraph of an open licence text is
a row of its own, so a long text costs no more than a short one. The data file is read when the screen opens,
not when the app starts. The texts are not translated.
