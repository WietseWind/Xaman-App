# Screen facts

A native module that gives JS the raw facts about the screen, the window and the device form, live, on iOS and
Android, with one JS API. Issue 606.

The module is **dormant**: no screen and no service of the app uses it. It is in the build so that the layout for
a new phone model can be made or corrected in JS and can change with an OTA update. The existing layout code
(`DeviceUtilsModule`, `SideSafeAreaView`, `src/common/helpers/`, `src/theme/sizes.ts`) does not use this module and
gives the same values as before.

| Part | File |
| --- | --- |
| JS API | `src/common/libs/screenFacts.ts` |
| iOS | `ios/Xaman/Libs/Utils/ScreenFacts/` (`ScreenFactsModule.m`, `ScreenFactsSnapshot.m`, `ScreenFactsReader.m`, `ScreenFactsLayoutRules.m`) |
| Android | `android/app/src/main/java/libs/screenfacts/` |
| Tests | `src/common/libs/__tests__/screenFacts.test.ts`, `ios/XamanTests/ScreenFactsTest.m`, `android/app/src/test/java/libs/screenfacts/ScreenFactsReaderTest.java` |

## Rules of the module

- **Facts only.** The native side gives each value as the OS gives it: numbers of enumerations stay numbers, sizes
  stay in the unit of the OS. It makes no decision ("this is a fold phone", "use this width"). Decisions are made in
  JS, where they can change with an OTA update. The names of the raw numbers are in `screenFacts.ts`.
- **Public API only.** Every field comes from an API that is in the documentation and the public headers of the OS
  (iOS 27.2 SDK, Android API 36). No private selector, no private key, no hidden API.
- **`null` means "the OS does not have it"**: an older OS version, a device without the part, or no window yet.
- **A number that is not finite is `null`** (JSON has no NaN and no infinity).
- API that came with iOS 26 and iOS 27 is called by its name at run time. The same binary works on an older iOS
  (the field is `null` there) and the files build with an older SDK.

## What "dormant" means here

- Nothing in `src/` imports `screenFacts.ts` (a jest test fails when a file does). The JS bundle of the app is the
  same with and without this change.
- The wrapper looks the native module up at each call, not at import.
- iOS: `ScreenFactsModule` has no constants and `requiresMainQueueSetup` is `NO`, so React Native makes the module
  object when JS first asks for it. It adds its observers when JS adds the first listener, and removes them with the
  last listener and at a reload.
- Android: `ScreenFactsPackage` is a `BaseReactPackage` with `needsEagerInit = false`: React Native makes the module
  object when JS first asks for it. The module has no `initialize()`. Its listeners exist only while JS listens.
- No new permission, entitlement, manifest entry or `Info.plist` key. No new dependency.
- What runs without a call from JS: on iOS, the three rules of "Layout rules" below read one value of the user
  defaults (`XamanScreenFactsLayoutRules`). Nothing writes that value until JS calls `setLayoutRules`, so each rule
  takes its own native value, as before.

## JS API

```ts
import ScreenFacts, { InterfaceOrientation, SizeClass, VerticalBarEdge } from '@common/libs/screenFacts';
```

| Call | Result |
| --- | --- |
| `isAvailable()` | `boolean`. False in a binary without the module. |
| `getSnapshot()` | The facts of now (`ScreenFactsSnapshot`). `undefined` in a binary without the module. |
| `getSnapshotSync()` | The same, as the answer of the call itself (see "The form that answers at once"). |
| `addListener(handler)` | Calls `handler(snapshot)` at each change. Returns the function that removes the listener. |
| `getRoots()` | The roots of `read` on this platform. |
| `read(root, name)` | One public property by its name: `{ available: true, value, type }` or `{ available: false, reason }`. Never rejects. |
| `readValue(root, name)` | The value of `read`, or `undefined`. |
| `getLayoutRules()` | `{ supported, stored }`: the values JS gave for the native rules (iOS). |
| `setLayoutRules(rules)` | Gives values for the native rules (iOS). See "Layout rules". |
| `resetLayoutRules()` | Removes all values: the native values are used again. |
| `diff(before, after)` | Helper, no native call: the paths that differ between two snapshots (`'window.safeAreaInsets.top'`). |
| `unitsPerLayoutUnit(snapshot)`, `toLayoutUnits(snapshot, value)` | Helpers: a size / rectangle / insets of the snapshot in the layout units of React Native. |
| `verticalBarEdgeOf(snapshot)` | Helper: the decision of the native vertical bar rule, made from the raw trait value. |

### The change event

The native side sends the snapshot again when a value in it changes. It compares each new snapshot with the last
one it sent to this JS instance: there is no event without a change.

- Many signals come for one change (a turn of the device changes the size, the safe area, the traits and the
  orientation). They are taken together: one look at the next turn of the UI thread, and one more 0.4 s later for
  values that settle after an animation of the system.
- Two events are at least 0.1 s apart. While the user drags the edge of a window (iPadOS), the size changes at each
  frame: JS then gets about ten events in a second, each with the size of that moment, and one at the end.
- The first listener gets one event with the facts of now. This is also so after a reload of the JS side (the new
  module object has sent nothing yet).
- `seq` goes up each time the facts differ from the snapshot before, for `getSnapshot` and for the event. Two
  snapshots with the same `seq` have the same facts. `seq` is kept for the life of the process.
- The signals are those of the OS (table below). A change that the app itself makes has no signal of the OS: a new
  root screen (`Navigation.setRoot`), another tab, a modal, a screen that hides the status bar. The facts under
  `rootViewController` (and `statusBar.hidden` on a phone where the safe area stays the same) are right in each
  snapshot, but no event comes for such a change alone: seen in a walk from the set-up screens to the home screen,
  where the tab bar came without an event. JS knows when it makes such a change: call `getSnapshot()` after it.
- The angle of a hinge changes all the time while a fold phone opens. It is compared in steps of 10 degrees; the
  status of the hinge (iOS) is compared as it is.

Signals that the module listens to while JS has a listener:

| Platform | Signal |
| --- | --- |
| iOS | A hidden view of the module in the window of the app (see below): `safeAreaInsetsDidChange`, `layoutSubviews`, `layoutMarginsDidChange`, `traitCollectionDidChange`, `didMoveToWindow` |
| iOS | Key-value observing of `UIWindowScene.effectiveGeometry` (iOS 16) |
| iOS | `UIHingeInteraction` on that view (iOS 27.1) |
| iOS | Notifications: application and scene activation, scene connect / disconnect, window key / visible, device orientation, content size category, screen mode, power state, thermal state, the accessibility settings of the snapshot, status bar frame and orientation, `systemPrefersReducedResourceUsage` (iOS 27) |
| Android | `OnGlobalLayoutListener` and `OnLayoutChangeListener` of the decor view of the activity |
| Android | `ComponentCallbacks.onConfigurationChanged`, `DisplayManager.DisplayListener`, the window state listener of `AndroidWindowLayout`, activity resume |
| Android | The hinge angle sensor (when the device has one), power save mode, thermal status |

iOS has no notification for the safe area or the size of a window: UIKit tells a view. So the module puts one
hidden view (`ScreenFactsProbeView`) behind all other views of the window of the app, the first time JS asks for a
snapshot. The view draws nothing, takes no touch and is not an accessibility element. It is removed at a reload.
Android adds no view.

While JS has a listener, iOS generates device orientation notifications (`UIDevice.orientation` is "unknown"
without them). The module ends that with the last listener.

### The form that answers at once

`getSnapshotSync()` gives the snapshot as the answer of the call: for code that runs while the bundle loads (sizes
that are made at import, as `src/theme/sizes.ts` does today with the constants of `DeviceUtilsModule`). The JS
thread waits for the UI thread of the app during the call (5 to 45 ms on the simulators). Android waits one second
at most and gives `undefined` after that: seen once, at the first start of the app on a loaded machine, where
`getSnapshot()` then answered. With a remote JS debugger the call is not possible: `undefined`. Code that uses this
form needs a path for `undefined`.

## The snapshot

Both platforms give one object with the same top form. The fields that only one platform has are in the tables of
that platform.

| Field | Meaning |
| --- | --- |
| `platform` | `'ios'` or `'android'` |
| `seq` | See "The change event" |
| `unit` | The unit of every size, rectangle and inset in the snapshot: `'pt'` (iOS, points) or `'px'` (Android, pixels) |
| `density` | Android: pixels per dp. `toLayoutUnits` divides by it |
| `window.bounds`, `window.safeAreaInsets` | The window of the app and its safe area (all four sides) |
| `screen.bounds`, `screen.nativeBounds`, `screen.scale` | The screen |
| `statusBar.hidden` | The status bar |
| `hinge.angle`, `hinge.unit` | The hinge of a fold phone: radians on iOS, degrees on Android. `null` on a phone without one |
| `device.model`, `device.systemName`, `device.systemVersion` | The device |

Rectangles are `{ x, y, width, height }`, sizes `{ width, height }`, insets `{ top, left, bottom, right }`.

### iOS

"Changes" tells when the value can change while the app runs. Each such change gives a change event.

**`window`**: the window of the app (`UIApplication.delegate.window`; the key window of the scene when the delegate
has none). `null` when there is no window.

| Field | Source | iOS | Changes |
| --- | --- | --- | --- |
| `bounds`, `frame` | `UIView.bounds`, `.frame` | all | turn, window resize (iPad), fold / unfold, split view |
| `safeAreaInsets` | `UIView.safeAreaInsets` | 11 | turn, resize, fold / unfold, status bar, a root view controller that comes or goes |
| `layoutMargins` | `UIView.layoutMargins` | 8 | with the safe area |
| `isKeyWindow`, `isHidden`, `windowLevel` | `UIWindow` | all | another window becomes key (an overlay) |
| `hasRootViewController` | `UIWindow.rootViewController != nil` | all | reload of the JS side, `setRoot` |
| `layoutRegions.safeArea` / `.margins` / `.readableContent`, each `.none` / `.horizontal` / `.vertical` | `-[UIView edgeInsetsForLayoutRegion:]` with `+[UIViewLayoutRegion safeAreaLayoutRegionWithCornerAdaptation:]` (and `margins…`, `readableContent…`); the three corner adaptations of `UIViewLayoutRegionAdaptivityAxis` | 26 | with the safe area |
| `barRegions.top` / `.left` / `.bottom` / `.right` | `-edgeInsetsForLayoutRegion:` with `+[UIViewLayoutRegion layoutRegionForBarOnEdge:]`: the bar of the system on that edge, with the default extent of the system | 27.2 | with the bars of the system |
| `reservedRegions.occlusion[]`, `.division[]`: `{ frame, margins, active }` | `-[UIView reservedRegionsOfKind:options:]` with `UIViewReservedRegionKind.occlusionRegionKind` / `.divisionRegionKind`, option "include inactive". A region that an element covers; a region where content should divide in two | 27.1 | fold / unfold, turn, resize |
| `cornerRadii.topLeft` / `.topRight` / `.bottomLeft` / `.bottomRight` | `-[UIView effectiveRadiusForCorner:]` of the window | 26 | - |
| `containerCornerRadii` (same four) | `-effectiveRadiusForCorner:` of the hidden view of the module, which fills the window and has the corner configuration `UICornerRadius.containerConcentricRadius` | 26 | window resize, fold / unfold |

**`scene`**: the window scene of that window. `null` when there is none. iOS has no safe area for a scene: the
safe area is a property of a view (`window.safeAreaInsets`).

| Field | Source | iOS | Changes |
| --- | --- | --- | --- |
| `activationState` | `UIScene.activationState` | 13 | foreground / background |
| `sessionRole` | `UISceneSession.role` | 13 | - |
| `windowCount`, `keyWindowIsAppWindow` | `UIWindowScene.windows`, `.keyWindow` | 13 / 15 | an overlay window |
| `bounds` | `UIWindowScene.coordinateSpace.bounds` | 13 | turn, resize, fold / unfold |
| `interfaceOrientation` | `UIWindowScene.interfaceOrientation` | 13 | turn |
| `isFullScreen` | `UIWindowScene.isFullScreen` | in the SDK for Mac Catalyst 16; iOS answers too (`false` on an iPhone); `null` when it does not | - |
| `effectiveGeometry.interfaceOrientation` | `UIWindowSceneGeometry` | 16 | turn |
| `effectiveGeometry.bounds` | `UIWindowSceneGeometry.coordinateSpace.bounds` | 26 | turn, resize |
| `effectiveGeometry.isInterfaceOrientationLocked` | `UIWindowSceneGeometry` | 26 | orientation lock of a view controller |
| `effectiveGeometry.isInteractivelyResizing` | `UIWindowSceneGeometry` | 26 | while the user drags the window edge (iPad) |
| `sizeRestrictions.minimumSize` / `.maximumSize` / `.allowsFullScreen` | `UISceneSizeRestrictions`. `null` when the system has no resizable scene for the app | 13 | the app sets them (`SceneDelegate.m`, "Layout rules") |
| `windowingBehaviors.closable` / `.miniaturizable` | `UISceneWindowingBehaviors` | 16 | - |

**`screen`**: the screen of the scene (`UIWindowScene.screen`).

| Field | Source | iOS | Changes |
| --- | --- | --- | --- |
| `bounds` | `UIScreen.bounds` | all | turn (not on a fold phone: see `docs/iphone-duo.md`) |
| `nativeBounds`, `nativeScale` | `UIScreen` (pixels; the scale of the panel: differs from `scale` with Display Zoom) | 8 | - |
| `scale` | `UIScreen.scale` | 4 | - |
| `fixedBounds` | `UIScreen.fixedCoordinateSpace.bounds` (always portrait up) | 8 | - |
| `maximumFramesPerSecond` | `UIScreen` | 10.3 | - |
| `currentMode.size`, `.pixelAspectRatio` | `UIScreenMode` | all | screen mode |
| `referenceDisplayModeStatus`, `potentialEDRHeadroom` | `UIScreen` | 16 | - |
| `isMainScreen` | `screen == UIScreen.mainScreen` | all | - |

**`statusBar`**: `UIStatusBarManager` of the scene (iOS 13): `frame` (zero when hidden), `hidden`, `style`.
Changes: a screen hides the bar, turn, fold / unfold.

**`traits`, `sceneTraits`, `screenTraits`**: the trait collection of the window, the scene and the screen.

| Field | Source (`UITraitCollection`) | iOS |
| --- | --- | --- |
| `userInterfaceIdiom` | the idiom (an iPhone app on an iPad says "phone") | 8 |
| `horizontalSizeClass`, `verticalSizeClass` | size classes | 8 |
| `displayScale`, `displayGamut`, `forceTouchCapability` | | 8 / 10 / 9 |
| `layoutDirection` | | 10 |
| `userInterfaceStyle`, `userInterfaceLevel` | light / dark; base / elevated | 12 / 13 |
| `preferredContentSizeCategory`, `legibilityWeight`, `accessibilityContrast` | text size, bold text, increase contrast | 10 / 13 / 13 |
| `activeAppearance` | | 14 |
| `imageDynamicRange`, `sceneCaptureState`, `typesettingLanguage` | | 17 |
| `listEnvironment` | | 18 |
| `tabAccessoryEnvironment`, `splitViewControllerLayoutEnvironment`, `hdrHeadroomUsageLimit`, `resolvesNaturalAlignmentWithBaseWritingDirection` | | 26 |
| `systemPrefersReducedResourceUsage` | | 27 |
| `verticalBarEdge` | the edge where the system puts the vertical bar | 27.1 |

Changes: turn, resize, fold / unfold, split view, the appearance and accessibility settings of the user.

**`verticalBar`**: what the vertical bar rule of the app reads. The native rule (`DeviceUtils.m`,
`XamanVerticalBarEdge`) reads `UITraitCollection.verticalBarEdge` of a view and of the window, and takes 1 or 2 as
"a bar on that edge" and every other value as "no vertical bar". `verticalBarEdgeOf(snapshot)` makes the same
decision from `windowEdge`.

| Field | Source | iOS |
| --- | --- | --- |
| `windowEdge`, `sceneEdge`, `screenEdge`, `rootViewEdge` | `UITraitCollection.verticalBarEdge` of the window, the scene, the screen and the view of the root view controller | 27.1 |
| `systemTraitsAffectingVerticalBarEdge`, `systemTraitsAffectingVerticalBarEdgeCount` | `UITraitCollection.systemTraitsAffectingVerticalBarEdge`: the public names of the traits that the OS says the edge depends on (`UITraitLayoutDirection`), and how many traits it gave. The OS also gives traits without a public name: those names are left out | 27.1 |

**`rootViewController`**: `null` while the window has none (a reload of the JS side).

| Field | Source | iOS |
| --- | --- | --- |
| `className` | the class of `UIWindow.rootViewController` | all |
| `view.frame`, `view.frameInWindow`, `view.safeAreaInsets` | its view, when loaded | 11 |
| `additionalSafeAreaInsets` | `UIViewController` | 11 |
| `supportedInterfaceOrientations`, `prefersStatusBarHidden`, `preferredStatusBarStyle`, `prefersHomeIndicatorAutoHidden`, `preferredScreenEdgesDeferringSystemGestures` | `UIViewController` | 6 to 11 |
| `prefersInterfaceOrientationLocked` | `UIViewController` | 26 |
| `preferredVerticalBarBehavior` | `UIViewController` (`UIVerticalBarBehavior`: 0 automatic, 1 disabled) | 27.1 |
| `presented.className`, `.modalPresentationStyle`, `.view` | `presentedViewController` | all |
| `tabBarController.className`, `.view`, `.selectedIndex`, `.count` | the tab bar controller: the root, or a child of it | all |
| `tabBarController.selectedView.frame` / `.frameInWindow` / `.safeAreaInsets` | the view of the selected tab: on a fold phone the vertical bar is in the safe area of this view, not in that of the window, in some states (`docs/iphone-duo.md`) | 11 |
| `tabBarController.tabBarMinimizeBehavior` | `UITabBarController` | 26 |
| `tabBarController.tabBar.frame`, `.frameInWindow`, `.safeAreaInsets`, `.hidden`, `.alpha`, `.translucent`, `.itemCount`, `.itemPositioning` | `UITabBar`: where the system draws the tab bar, and how large | all |

Changes: turn, resize, fold / unfold (with an event); a new root screen, another tab, a modal (no event of their
own: see "The change event").

**`hinge`**: `null` until the OS tells a hinge (a phone without one; iOS before 27.1). The OS tells it a moment
after the module starts to look: the first snapshot of a JS instance has `null` on a fold phone too, and a change
event with the hinge follows for a listener.

| Field | Source | iOS |
| --- | --- | --- |
| `status` | `UIHinge.status` (`UIHingeStatus`: 0 unknown, 1 closed, 2 partially open, 3 fully open), from a `UIHingeInteraction` | 27.1 |
| `angle`, `unit: 'rad'` | `UIHinge.angle` | 27.1 |

**`device`**

| Field | Source |
| --- | --- |
| `machine` | `uname()`: the hardware identifier (`iPhone18,1`). On a simulator: the machine of the Mac |
| `simulatorModelIdentifier` | Simulator only: the environment value `SIMULATOR_MODEL_IDENTIFIER`. `null` on a device |
| `model`, `localizedModel`, `systemName`, `systemVersion` | `UIDevice` |
| `userInterfaceIdiom` | `UIDevice.userInterfaceIdiom` |
| `orientation`, `isGeneratingDeviceOrientationNotifications` | `UIDevice.orientation`: 0 (unknown) until JS has a listener |
| `isMultitaskingSupported` | `UIDevice` |

**`process`** (`NSProcessInfo`): `isiOSAppOnMac`, `isMacCatalystApp`, `isLowPowerModeEnabled`, `thermalState`,
`operatingSystemVersion` (`{ majorVersion, minorVersion, patchVersion }`), `operatingSystemVersionString`,
`processorCount`, `activeProcessorCount`, `physicalMemory`. Changes: low power mode, thermal state.

**`application`** (`UIApplication`): `applicationState`, `supportsMultipleScenes`, `connectedSceneCount`,
`preferredContentSizeCategory`, `userInterfaceLayoutDirection`, `systemPrefersReducedResourceUsage` (iOS 27),
and `supportedInterfaceOrientationsForWindow`: the orientations the app answers for its window (`AppDelegate.m`).

**`accessibility`** (the `UIAccessibility…` functions): `isBoldTextEnabled`, `isReduceMotionEnabled`,
`isReduceTransparencyEnabled`, `isDarkerSystemColorsEnabled`, `isInvertColorsEnabled`, `isGrayscaleEnabled`,
`isVoiceOverRunning`, `isSwitchControlRunning`, `isAssistiveTouchRunning`, `shouldDifferentiateWithoutColor`,
`isOnOffSwitchLabelsEnabled`, `prefersCrossFadeTransitions`, `isGuidedAccessEnabled`.

**`infoPlist`**: what the build says about the window of the app, fixed for a build:
`UISupportedInterfaceOrientations`, `UISupportedInterfaceOrientationsIPad`, `UIRequiresFullScreen`, `UIDeviceFamily`,
`UIViewControllerBasedStatusBarAppearance`, `UIStatusBarHidden`, `UILaunchStoryboardName`,
`UIApplicationSupportsMultipleScenes`, `DTSDKName`, `DTPlatformVersion`, `MinimumOSVersion`.

**`layoutRules`**: `stored` (what JS gave, see "Layout rules"), `isPadDevice` and `padLayoutSize` (what the native
rule answers now).

### Android

Sizes are pixels. `existing` holds what the layout classes of the app tell today; the module reads them and does
not refresh or change them.

| Field | Source | API | Changes |
| --- | --- | --- | --- |
| `density`, `metrics.*` | `Resources.getDisplayMetrics()`: `density`, `densityDpi`, `scaledDensity`, `xdpi`, `ydpi`, `widthPixels`, `heightPixels` | 1 | display size setting, another display |
| `window.bounds` | `WindowManager.getCurrentWindowMetrics().getBounds()` | 30 | split screen, fold / unfold, turn, free-form resize |
| `window.maximumBounds`, `screen.bounds` | `WindowManager.getMaximumWindowMetrics().getBounds()` | 30 | fold / unfold, turn |
| `window.metricsDensity` | `WindowMetrics.getDensity()` | 34 | another display |
| `window.decorFrameOnScreen`, `.visibleDisplayFrame`, `.layoutDirection` | the decor view of the activity | 1 | layout, keyboard |
| `window.isInMultiWindowMode`, `.isInPictureInPictureMode`, `.requestedOrientation` | `Activity` | 24 | split screen |
| `window.softInputMode`, `.layoutInDisplayCutoutMode` | `Window.getAttributes()` | 1 / 28 | - |
| `window.safeAreaInsets` | the insets of the system bars and the display cutout together (`insets.systemBarsAndCutout`) | 30 (older: system window insets) | with the insets |
| `insets.source` | `'rootWindowInsets'` (`View.getRootWindowInsets()` of the decor view) or `'windowMetrics'` when the view is not attached | 23 / 30 | - |
| `insets.types.<type>.insets`, `.insetsIgnoringVisibility`, `.visible` | `WindowInsets.getInsets(type)`, `getInsetsIgnoringVisibility(type)`, `isVisible(type)` for `statusBars`, `navigationBars`, `captionBar`, `ime`, `systemGestures`, `mandatorySystemGestures`, `tappableElement`, `displayCutout`, `systemOverlays` (35) | 30 | bars shown / hidden, keyboard, gesture navigation, turn, split screen |
| `insets.types.<type>.boundingRects` | `WindowInsets.getBoundingRects(type)` | 35 | caption bar, bars |
| `insets.byTypeBit` | `getInsets(1 << bit)` for bit 0 to 15, each bit that has insets: also a type this build has no name for | 30 | - |
| `insets.stableInsets`, `.isRound`, `.isConsumed`, `.frame` | `WindowInsets` | 23 / 35 (`frame`) | - |
| `insets.cutout.safeInsets`, `.boundingRects[]`, `.waterfallInsets`, `.pathPoints` | `DisplayCutout`: the safe insets, the rectangle of each cutout, the curved edges, and the outline of the cutout as points `[x, y, x, y, …]` (`getCutoutPath()`, at most 256 points) | 28 / 30 / 31 | turn, fold / unfold |
| `insets.roundedCorners.topLeft` … : `{ radius, center }` | `WindowInsets.getRoundedCorner(position)` | 31 | turn, split screen |
| `insets.privacyIndicatorBounds` | `WindowInsets.getPrivacyIndicatorBounds()` | 31 | - |
| `screen.displayId`, `.name`, `.state`, `.rotation`, `.flags`, `.refreshRate`, `.isValid`, `.isHdr`, `.isWideColorGamut` | `Display` of the activity | 1 to 26 | turn, another display |
| `screen.mode`, `.supportedModes[]`: `{ modeId, physicalWidth, physicalHeight, refreshRate }`; `screen.nativeBounds` | `Display.getMode()`, `getSupportedModes()` | 23 | fold / unfold |
| `screen.cutout`, `screen.roundedCorners` | `Display.getCutout()`, `Display.getRoundedCorner()` | 29 / 31 | fold / unfold |
| `screen.scale` | the density | 1 | - |
| `displays[]`: `{ displayId, name, state, flags, rotation, mode }` | `DisplayManager.getDisplays()` | 17 | a display comes or goes |
| `configuration.*` | `Configuration`: `screenWidthDp`, `screenHeightDp`, `smallestScreenWidthDp`, `densityDpi`, `orientation`, `screenLayout`, `uiMode`, `colorMode`, `fontScale`, `fontWeightAdjustment` (31), `keyboard`, `keyboardHidden`, `hardKeyboardHidden`, `navigation`, `touchscreen`, `layoutDirection`, `isScreenRound`, `isScreenWideColorGamut`, `isScreenHdr`, `isNightModeActive` (30) | 1 to 31 | every configuration change |
| `statusBar.hidden`, `.height` | `WindowInsets` type `statusBars` | 30 | bar shown / hidden |
| `hinge.angle`, `unit: 'deg'`, `.maximumRange`, `.sensorName` | the sensor `TYPE_HINGE_ANGLE`: 0 closed, 180 flat. `angle` is `null` until the sensor gave a value (the module listens to it while JS has a listener). `hinge` is `null` on a device without the sensor | 30 | fold / unfold |
| `features.<name>` | `PackageManager.hasSystemFeature()` for the hinge angle sensor, free-form windows, picture in picture, activities on secondary displays, PC, watch, television, automotive, touchscreen, portrait, landscape, window magnification | 1 | - |
| `power.isPowerSaveMode`, `.isInteractive`, `.thermalStatus` | `PowerManager` | 21 / 29 | power save mode, thermal status |
| `device.brand`, `.manufacturer`, `.model`, `.device`, `.product`, `.hardware`, `.systemVersion`, `.sdkInt`, `.codename` | `android.os.Build` | 1 | - |
| `existing.windowState` | `AndroidWindowLayout.currentWindowState()` (the payload of the event `androidWindowStateChanged`) | - | as that event |
| `existing.isFoldCapable`, `.foldLayout`, `.windowLayout` | `AndroidWindowLayout.isFoldCapable()`, `.phoneBox()`, `.windowBox()` (dp; the constants `androidFoldLayout` and `androidWindowLayout` of `DeviceUtilsModule`) | - | - |
| `existing.safeAreaInsets` | `SafeAreaInsets`: `statusBarHeight`, `navigationBarHeight`, `hasVirtualNavigation` | - | insets |

## Read by name

`read(root, name)` reads one public property of the OS by its name. Its purpose: a property that a later OS
version adds can be read without a store build.

**For public API only.** The name must be a property or getter that is in the public documentation of the OS. The
OS cannot tell a public name from a name that is not in its documentation: the native side refuses every name that
starts with an underscore, but the caller is the one who must make sure that the name is public. An app that calls
API that is not public can be refused by the stores.

`root` is one of a fixed list (`getRoots()`):

| iOS root | Object |
| --- | --- |
| `screen`, `screenMode` | `UIScreen` of the scene, its `currentMode` |
| `window`, `keyWindow` | the window of the app, `UIWindowScene.keyWindow` |
| `windowScene`, `sceneGeometry`, `sizeRestrictions`, `windowingBehaviors`, `statusBarManager` | `UIWindowScene` and its `effectiveGeometry`, `sizeRestrictions`, `windowingBehaviors`, `statusBarManager` |
| `traitCollection`, `sceneTraitCollection`, `screenTraitCollection` | `UITraitCollection` of the window, the scene, the screen |
| `rootViewController`, `rootView`, `tabBarController`, `tabBar` | the root view controller, its view, the tab bar controller, its tab bar |
| `hinge` | the last `UIHinge` |
| `device`, `processInfo`, `application` | `UIDevice.currentDevice`, `NSProcessInfo.processInfo`, `UIApplication.sharedApplication` |

| Android root | Object |
| --- | --- |
| `display`, `displayMode` | `Display` of the activity, its mode |
| `windowMetrics`, `maximumWindowMetrics` | `WindowManager.getCurrentWindowMetrics()`, `getMaximumWindowMetrics()` |
| `configuration`, `displayMetrics` | `Resources.getConfiguration()`, `getDisplayMetrics()` |
| `insets`, `displayCutout` | `View.getRootWindowInsets()` of the decor view, its `DisplayCutout` |
| `window`, `decorView` | `Window` of the activity, its decor view |
| `powerManager` | `PowerManager` |
| `build`, `buildVersion` | the static fields of `android.os.Build`, `android.os.Build.VERSION` |

What the native side takes as a property, and what it gives:

| | iOS | Android |
| --- | --- | --- |
| Name | A letter, then letters and digits, 64 at most | A letter, then letters, digits and underscores (`SDK_INT`), 64 at most |
| Property | A declared Objective-C property of the object (its name, `hidden`, or the name of its getter, `isHidden`). The OS declares some public properties in a category, and the run time then has no declaration for them (`UIView.hidden`, `NSProcessInfo.lowPowerModeEnabled`): for such a name the getter is taken when its name starts with `is`, `has`, `can`, `should`, `supports` or `prefers`, or when the object also has the setter (`alpha` and `setAlpha:`); only a number, a `BOOL` or a struct then, no object. A method that is an action (`becomeFirstResponder`) is neither, and is never called | A public field, or a public method without arguments whose name starts with `get`, `is`, `has`, `can`, `should` or `supports` (`rotation` finds `getRotation`). A method with another name is never called |
| Types | Integers, `BOOL`, `float`, `double`, `NSString`, `NSNumber`, `CGRect`, `CGSize`, `CGPoint`, `UIEdgeInsets`, `NSDirectionalEdgeInsets`, `CGVector`, `UIOffset`, `CGAffineTransform`, `NSOperatingSystemVersion` | Numbers, `boolean`, `char`, `String`, `CharSequence`, `Rect`, `RectF`, `Point`, `PointF`, `Insets`, `Size`, `SizeF` |
| The call | The type is read from the declaration before the call. No key-value coding. An exception of the getter is caught | The type is read from the declaration before the call. No `setAccessible`. An exception of the getter is caught |

A refusal is a result, never an exception: `{ available: false, reason }`.

| `reason` | Meaning |
| --- | --- |
| `unknownRoot` | The root is not in the list |
| `invalidName` | The name is not a plain property name (empty, a dot, a colon, a space, not a string, too long) |
| `privateName` | The name starts with an underscore |
| `noObject` | The root has no object now (no window, no scene, no hinge) |
| `notAProperty` | The object has no such property. Also the answer on an OS version that does not have it |
| `hasArguments` | The getter takes arguments |
| `unsupportedType` | The property is an object, a class, a pointer, a block or a struct that is not in the list. `type` has the declared type |
| `exception` | The getter failed |
| `notSupported` | This binary has no module (made by the JS wrapper) |

Examples:

```ts
await ScreenFacts.read('screen', 'maximumFramesPerSecond'); // { available: true, value: 120, type: 'q' }
await ScreenFacts.read('window', 'safeAreaInsets');         // { available: true, value: { top: 62, left: 0, bottom: 34, right: 0 }, type: '{UIEdgeInsets=dddd}' }
await ScreenFacts.read('traitCollection', 'verticalBarEdge'); // iOS 27.1: 0, 1 or 2. Before: { available: false, reason: 'notAProperty' }
await ScreenFacts.read('window', 'rootViewController');     // { available: false, reason: 'unsupportedType', type: '@"UIViewController"' }
await ScreenFacts.read('window', 'becomeFirstResponder');   // { available: false, reason: 'notAProperty' }
await ScreenFacts.read('display', 'refreshRate');           // Android: { available: true, value: 120, type: 'float' }
await ScreenFacts.read('windowMetrics', 'bounds');         // Android: value { left, top, right, bottom } (the fields of Rect)
await ScreenFacts.read('configuration', 'smallestScreenWidthDp');
```

## Layout rules

Some device rules run in native code before JS runs, so JS cannot make them. For each of them JS can give the
value, with `setLayoutRules`. The native side keeps the values on the device (user defaults,
`XamanScreenFactsLayoutRules`) and uses them from then on, also at the next start of the app, before JS runs.

**Without a value from JS a rule takes its own native value: the behaviour of the app is the same as before.**
Nothing in the app calls `setLayoutRules`.

| Rule (iOS) | Native value | Key in `setLayoutRules` | Used |
| --- | --- | --- | --- |
| iPad: the short side of the screen from which the app has one layout size of its own (`DeviceUtils.m`) | 600 pt | `padShortSideMin` (0 to 100000) | at the next start of the JS side (it is a constant of `DeviceUtilsModule`) |
| iPad: that layout size (`DeviceUtils.m`, `padLayoutSize`) | 430 × 932, 390 × 844 or 375 wide, by the height of the screen | `padLayoutSize: { width, height }` (100 to 10000 each) | at the next start of the JS side; the window size request and the orientations follow it |
| The orientations of the app (`AppDelegate.m`) | portrait; all on an iPad that has a layout size | `orientationMask` (bits of `InterfaceOrientationMask`) | at once |
| The window size request to the system (`SceneDelegate.m`) | the iPad layout size as the maximum, and as the minimum while the window is not smaller | `sceneMinimumSize`, `sceneMaximumSize` (100 to 10000 each side) | at once, and each time the scene becomes active |

- `setLayoutRules(rules)` takes the place of everything that was stored. A value that is not valid is left out, an
  unknown key too. `setLayoutRules({})` and `resetLayoutRules()` remove everything.
- The values stay on the device until JS sets them again, also when the JS bundle changes. JS that uses them should
  set them (or reset them) at each start.
- The iPad rules do nothing on an iPhone: an iPhone never has a layout size of its own.
- The orientations have a second half in JS: the `layout.orientation` option of react-native-navigation
  (`navigator.ts`: all on an iPad with a layout size, portrait on a phone). The interface turns to an orientation
  that both allow. `setLayoutRules` tells the system that the orientations changed: call it after a change of that
  option.
- Android: `{ supported: false }`. Its rules are in the table of the pull request; JS already gives the column
  width of the window (`DeviceUtilsModule.setAndroidWindowColumnWidth`).

## What is not available

There is no public API for these, and the module does not give them:

- **iOS: the shape of the camera housing (Dynamic Island, notch).** The public facts are the safe area, the status
  bar frame and, from iOS 27.1, the reserved regions (`window.reservedRegions.occlusion`: rectangles, no shape).
  On the simulators of iOS 27.2: iPhone 17 Pro, one rectangle of 402 x 54 pt at the top (the full width, not the
  island); iPhone Duo closed, the camera hole (37 x 37 pt at 399.7, 29.3) and its column (84 x 174 pt).
- **iOS: the corner radius of the display as a property of the screen.** From iOS 26 `window.containerCornerRadii`
  is what `UIView.effectiveRadiusForCorner:` answers for a view that fills the window and takes the radius of its
  container (62 pt on the iPhone 17 Pro simulator). Before iOS 26: `null`.
- **iOS: the safe area of a scene.** A safe area belongs to a view.
- **iOS: the identifier of a reserved region** (`UIViewReservedRegionIdentifier` has no public value).
- **iOS before 27.1: the place of the system window controls of iPadOS.** From iOS 27.1 they are one of the
  `window.reservedRegions.occlusion` rectangles (41 x 22 pt at 21, 6 on the iPad simulator). On iOS 26,
  `window.layoutRegions` with a corner adaptation is the public way to stay clear of them.
- **iOS: the state of the fold phone as one value** ("cover", "open", "split"). The public facts are the hinge
  status and angle, the reserved regions (`division`: the fold line, 40 pt wide with margins of 20 pt, when the
  phone is open), the vertical bar edge, and the sizes of the window and the screen (open, `screen` is the inner
  screen: 951 x 669 pt, `isMainScreen` false).
- **Android: the fold line and its state as `FoldingFeature`.** That is in the Jetpack library
  `androidx.window`, which the app does not have. The module gives the hinge angle sensor, the displays and the
  window metrics.
- **Android: the navigation mode** (gesture or buttons) as a value: it is not public. The insets of
  `navigationBars`, `systemGestures` and `tappableElement` are.
- A fact of one view of the app (the safe area of a screen inside a tab). The module gives the window, the root
  view controller, the tab bar controller and the selected tab. `SideSafeAreaView` (existing) reports one view.

## Tests

| Test | What it covers |
| --- | --- |
| `screenFacts.test.ts` (jest) | The wrapper: a binary without the module, the answers of the native side as they are, answers without a form, listeners, bad input, the helpers. Nothing in `src/` or `index.js` imports the wrapper |
| `ScreenFactsTest.m` (XCTest, in the app on a simulator) | The conversion of values, every refusal of the read-by-name function (no call for a refused name), the real objects (an action of the window or the device is never run), the roots, the snapshot against the real window / screen / traits, JSON validity, the change comparison, the layout rules (bad values, nothing stored = the native values, `AppDelegate` and `DeviceUtilsModule` with and without a value) |
| `ScreenFactsReaderTest.java` (JVM) | The conversion of values, every refusal of the read-by-name function (no call for a refused name), static fields, classes that are not public, the change comparison |

The values on real windows (a notch iPhone, the iPhone Duo in each state, an iPad with window resize and rotation,
Android with a fold emulator and split screen) are checked with a Release build and a temporary hook that calls the
module; see the pull request of issue 606 for the values and for what is not proven.
