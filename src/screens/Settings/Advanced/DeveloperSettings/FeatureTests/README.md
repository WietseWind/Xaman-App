# Feature tests (issue #745)

Settings → Advanced → 7 fast taps on the version (with developer mode on) → Developer settings → **Feature tests**.

Each row opens one test page for a native module that no other screen of the app uses yet. With these pages the
module can be checked on a real phone with the store build.

| Page | Folder | Screen name |
|---|---|---|
| Bluetooth LE | `Bluetooth/` | `AppScreens.Settings.FeatureTests.Bluetooth` |
| NFC transport | `NfcTransport/` | `AppScreens.Settings.FeatureTests.NfcTransport` |
| Age range | `AgeRange/` | `AppScreens.Settings.FeatureTests.AgeRange` |
| Passkeys | `Passkeys/` | `AppScreens.Settings.FeatureTests.Passkeys` |
| Vault store | `VaultStore/` | `AppScreens.Settings.FeatureTests.VaultStore` |
| Post-quantum engine | `PostQuantum/` | `AppScreens.Settings.FeatureTests.PostQuantum` |

## The contract: a page changes only its own folder

The six pages are built at the same time, each in its own pull request. So that these pull requests never touch the
same file:

- **A page edits only the files in its own folder** (its view, its styles, its index, and new files there: helpers,
  texts, a `__tests__` folder).
- **A page does not edit a shared file.** Shared files are: `pages.ts`, `index.ts` and `components/` of this folder,
  `README.md`, the developer panel (`../DeveloperSettingView.tsx`), `src/screens/index.ts`,
  `src/common/constants/screens.ts`, the locale files, and `e2e/23_developer_panel.feature` with its steps.
- All six screens are registered already (screen name, list of screens, row on the panel). A page keeps:
  - the default export of its `index.ts` (the view class) and the name of its view file;
  - `static screenName` of the view;
  - the root test id (`viewTestID` of its entry in `pages.ts`); the frame `FeatureTestScreen` sets it.
- An end-to-end scenario of a page goes into a new feature file of that page, not into
  `e2e/23_developer_panel.feature`. That feature only checks that the page opens (root test id) and that the back
  button goes back to the panel.
- If a page needs a change in a shared file, that change is a separate pull request before the pull request of the
  page.

## Shared parts (import, do not edit)

```tsx
import { FeatureTestScreen, ResultBox, formatRaw } from '../components';
import { FEATURE_TEST_PAGES } from '../pages';
```

- `FeatureTestScreen`: the frame of a page. It gives the header with the back button (test id `back-button`) and the
  name of the module, the root test id, and a scroll view (test id `<viewTestID>-scroll`).
- `ResultBox`: shows the raw result and the raw error of one call as text that the user can select and copy. Props:
  `testID`, `title`, `result`, `error`. Test ids: `<testID>` (box), `<testID>-result`, `<testID>-error`,
  `<testID>-empty`. Give the result and the error as the call gave them: the box makes the text (`formatRaw`).
- `formatRaw(value)`: the text that `ResultBox` shows. A string stays as it is; other values become JSON. An error
  shows its name, its message and all its own fields (for example `code`, `domain`, `userInfo`), but not its stack.
  Bytes (`Uint8Array`, `ArrayBuffer`) show as `hex:…`.
- `FEATURE_TEST_PAGES.<Page>`: the title and the test ids of a page.
- Rows, sections and switches: the page can use `SettingsSection` and `SettingsRow` from
  `@screens/Settings/SettingsSection` and the components of `@components/General`.

## Rules for every page

1. **Every user can reach these pages** (they are in the store app). A page never reads, shows or changes an
   account, a key, the vault of the user or a sign request. It works on test data of its own, with a fixed test name.
2. **NFC:** read commands only for a wallet card. A write goes only to an empty NDEF tag, after a question, and never
   to a wallet card.
3. **Raw values:** a page shows the raw result and the raw error of each call as text that can be copied
   (`ResultBox`), and has a test id on every control.
4. **JavaScript only:** no native change, no new dependency, no change of a patch.
5. **English texts only:** the texts of a test page are plain strings in the folder of the page. They do not go into
   the locale files (`src/locale`), and a page does not use `Localize.t` for a text of its own.
6. A dialog of the system uses the helpers of the app (`Prompt` of `@common/helpers/interface`, or `Alert.alert`), so
   that the rules of the lock screen hold (`@common/helpers/alertGate`).
7. A page ends what it started when the user leaves it (a scan, a session, a connection, a listener): in
   `componentWillUnmount`.

## Tests

- Unit tests of a page: in `__tests__` in the folder of the page.
- `__tests__/featureTests.test.tsx` of this folder checks that each page is registered, has its root test id, and
  that `ResultBox` shows raw values. It must pass with every page.
- Each page is checked on real phones (the rows of issue #632).
