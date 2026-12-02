/**
 * Screen facts
 * Raw facts about the screen, the window and the device form through the native ScreenFactsModule
 * (docs/screen-facts.md): one snapshot, one change event, and a read-by-name function for public
 * properties of the OS.
 *
 * The native side gives facts only (numbers as the OS gives them, `null` when the OS does not have the
 * fact). Every decision about a layout is made from them in JS, so that it can change with an OTA update.
 * The names of the raw numbers (orientation, size class, ...) are in this file for the same reason.
 *
 * Nothing here runs at start-up. The native module is looked up at the first call, not at import.
 */
import { NativeEventEmitter, NativeModules } from 'react-native';

/* Const ==================================================================== */
const NATIVE_EVENT = 'ScreenFactsChanged';

/* Types ==================================================================== */
// type aliases (not interfaces): they are also "an object of numbers" for toLayoutUnits
export type ScreenFactsRect = {
    x: number | null;
    y: number | null;
    width: number | null;
    height: number | null;
};

export type ScreenFactsSize = {
    width: number | null;
    height: number | null;
};

export type ScreenFactsInsets = {
    top: number | null;
    left: number | null;
    bottom: number | null;
    right: number | null;
};

/**
 * The snapshot. The fields that both platforms have are typed here; every field is in
 * docs/screen-facts.md. A field is `null` when the OS does not have the fact (an older OS version, no
 * window yet).
 */
export interface ScreenFactsSnapshot {
    platform: 'ios' | 'android';
    // goes up each time the facts differ from the snapshot before
    seq: number;
    // the unit of sizes and insets: points on iOS, pixels on Android (see toLayoutUnits)
    unit: 'pt' | 'px';
    // Android: pixels per dp
    density?: number | null;
    window: {
        bounds: ScreenFactsRect | null;
        safeAreaInsets: ScreenFactsInsets | null;
        [key: string]: any;
    } | null;
    screen: {
        bounds: ScreenFactsRect | null;
        nativeBounds: ScreenFactsRect | null;
        scale: number | null;
        [key: string]: any;
    };
    statusBar: { hidden: boolean; [key: string]: any } | null;
    hinge: { angle: number | null; unit: 'rad' | 'deg'; status?: number | null; [key: string]: any } | null;
    device: { model: string | null; systemName: string | null; systemVersion: string | null; [key: string]: any };
    [key: string]: any;
}

export type ScreenFactsReadReason =
    // the root is not in the list of this platform (getRoots)
    | 'unknownRoot'
    // the name is not a plain property name
    | 'invalidName'
    // the name starts with an underscore
    | 'privateName'
    // the root has no object now (no window, no scene, no hinge)
    | 'noObject'
    // the object has no public property with this name (also: this OS version does not have it)
    | 'notAProperty'
    // the getter takes arguments
    | 'hasArguments'
    // the property is not a number, a boolean, a string or a known value type
    | 'unsupportedType'
    // the getter failed
    | 'exception'
    // this binary has no ScreenFactsModule
    | 'notSupported';

export type ScreenFactsValue = number | boolean | string | null | { [key: string]: number | null };

export type ScreenFactsReadResult =
    | { available: true; value: ScreenFactsValue; type: string }
    | { available: false; reason: ScreenFactsReadReason; type?: string };

/**
 * Values for the device rules that native code decides before JS runs (iOS). Each one is optional: a
 * rule without a value from JS keeps its native value. See docs/screen-facts.md, "Layout rules".
 */
export interface ScreenFactsLayoutRules {
    // iPad: the short side of the screen (points) from which the app has one layout size of its own
    padShortSideMin?: number;
    // iPad: that layout size (points)
    padLayoutSize?: { width: number; height: number };
    // the orientations of the app: bits of InterfaceOrientationMask
    orientationMask?: number;
    // the window size request to the system (points)
    sceneMinimumSize?: { width: number; height: number };
    sceneMaximumSize?: { width: number; height: number };
}

export interface ScreenFactsLayoutRulesState {
    // false on Android (it has none of these rules) and in a binary without the module
    supported: boolean;
    // what is stored now: the valid part of what JS gave
    stored: ScreenFactsLayoutRules;
}

/* Names of raw values ======================================================= */
// iOS: UIInterfaceOrientation (scene.interfaceOrientation)
export const InterfaceOrientation = {
    unknown: 0,
    portrait: 1,
    portraitUpsideDown: 2,
    // the home button / the bottom of the device is on the right
    landscapeRight: 3,
    landscapeLeft: 4,
} as const;

// iOS: UIInterfaceOrientationMask (layout rule `orientationMask`, application.supportedInterfaceOrientationsForWindow)
export const InterfaceOrientationMask = {
    portrait: 2,
    portraitUpsideDown: 4,
    landscapeRight: 8,
    landscapeLeft: 16,
    landscape: 24,
    allButUpsideDown: 26,
    all: 30,
} as const;

// iOS: UIDeviceOrientation (device.orientation)
export const DeviceOrientation = {
    unknown: 0,
    portrait: 1,
    portraitUpsideDown: 2,
    landscapeLeft: 3,
    landscapeRight: 4,
    faceUp: 5,
    faceDown: 6,
} as const;

// iOS: UIUserInterfaceSizeClass (traits.horizontalSizeClass, traits.verticalSizeClass)
export const SizeClass = { unspecified: 0, compact: 1, regular: 2 } as const;

// iOS: UIUserInterfaceIdiom (traits.userInterfaceIdiom, device.userInterfaceIdiom)
export const InterfaceIdiom = { unspecified: -1, phone: 0, pad: 1, tv: 2, carPlay: 3, mac: 5, vision: 6 } as const;

// iOS: UIUserInterfaceStyle (traits.userInterfaceStyle)
export const InterfaceStyle = { unspecified: 0, light: 1, dark: 2 } as const;

// iOS: UITraitEnvironmentLayoutDirection (traits.layoutDirection)
export const LayoutDirection = { unspecified: -1, leftToRight: 0, rightToLeft: 1 } as const;

// iOS: UIDisplayGamut (traits.displayGamut)
export const DisplayGamut = { unspecified: -1, sRGB: 0, P3: 1 } as const;

// iOS 27.1: UIVerticalBarEdge (traits.verticalBarEdge, verticalBar.*)
export const VerticalBarEdge = { unspecified: 0, leading: 1, trailing: 2 } as const;

// iOS 27.1: UIHingeStatus (hinge.status)
export const HingeStatus = { unknown: 0, closed: 1, partiallyOpen: 2, fullyOpen: 3 } as const;

// iOS: NSProcessInfoThermalState (process.thermalState)
export const ThermalState = { nominal: 0, fair: 1, serious: 2, critical: 3 } as const;

// iOS: UISceneActivationState (scene.activationState)
export const SceneActivationState = {
    unattached: -1,
    foregroundActive: 0,
    foregroundInactive: 1,
    background: 2,
} as const;

// Android: Surface.ROTATION_* (screen.rotation)
export const AndroidRotation = { rotation0: 0, rotation90: 1, rotation180: 2, rotation270: 3 } as const;

// Android: Configuration.ORIENTATION_* (configuration.orientation)
export const AndroidOrientation = { undefined: 0, portrait: 1, landscape: 2 } as const;

/* Native ==================================================================== */
// looked up at each call: no work at import, and a reload of the JS side gets the new module
const nativeModule = (): any => {
    return NativeModules.ScreenFactsModule;
};

const hasFunction = (name: string): boolean => {
    return typeof nativeModule()?.[name] === 'function';
};

const isObject = (value: unknown): value is { [key: string]: any } => {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const isSnapshot = (value: unknown): value is ScreenFactsSnapshot => {
    return isObject(value) && (value.platform === 'ios' || value.platform === 'android');
};

const notSupported = (): ScreenFactsReadResult => {
    return { available: false, reason: 'notSupported' };
};

const asLayoutRulesState = (value: unknown): ScreenFactsLayoutRulesState => {
    if (!isObject(value)) {
        return { supported: false, stored: {} };
    }
    return { supported: value.supported === true, stored: isObject(value.stored) ? value.stored : {} };
};

/* Lib ==================================================================== */
/**
 * This binary has the native module. False in a store build from before the module.
 */
const isAvailable = (): boolean => {
    return hasFunction('getSnapshot');
};

/**
 * The facts of now. Resolves undefined in a binary without the module.
 */
const getSnapshot = async (): Promise<ScreenFactsSnapshot | undefined> => {
    if (!hasFunction('getSnapshot')) {
        return undefined;
    }
    const snapshot = await nativeModule().getSnapshot();
    return isSnapshot(snapshot) ? snapshot : undefined;
};

/**
 * The facts of now as the answer of the call itself, for code that runs while the bundle loads (sizes
 * that are made at import). The JS thread waits for the UI thread of the app. Undefined in a binary
 * without the module, with a remote debugger, and when the native side gave no answer in time.
 */
const getSnapshotSync = (): ScreenFactsSnapshot | undefined => {
    if (!hasFunction('getSnapshotSync')) {
        return undefined;
    }
    try {
        const snapshot = nativeModule().getSnapshotSync();
        return isSnapshot(snapshot) ? snapshot : undefined;
    } catch {
        return undefined;
    }
};

/**
 * Calls `handler` with a new snapshot each time a fact changes (safe area, window size, traits,
 * orientation, scene geometry, status bar, hinge, ...), and once with the facts of now after the first
 * listener is added. The native side compares with the last snapshot it sent: no event without a change.
 * Returns the function that removes the listener. Does nothing in a binary without the module.
 */
const addListener = (handler: (snapshot: ScreenFactsSnapshot) => void): (() => void) => {
    const native = nativeModule();
    if (!native || typeof handler !== 'function') {
        return () => {};
    }
    const emitter = new NativeEventEmitter(native);
    const subscription = emitter.addListener(NATIVE_EVENT, (snapshot: unknown) => {
        if (isSnapshot(snapshot)) {
            handler(snapshot);
        }
    });
    let removed = false;
    return () => {
        if (!removed) {
            removed = true;
            subscription.remove();
        }
    };
};

/**
 * The roots of `read` on this platform. An empty list in a binary without the module.
 * iOS: screen, screenMode, window, keyWindow, windowScene, sceneGeometry, sizeRestrictions,
 * windowingBehaviors, statusBarManager, traitCollection, sceneTraitCollection, screenTraitCollection,
 * rootViewController, rootView, tabBarController, tabBar, hinge, device, processInfo, application.
 * Android: display, displayMode, windowMetrics, maximumWindowMetrics, configuration, insets,
 * displayCutout, displayMetrics, window, decorView, powerManager, build, buildVersion.
 */
const getRoots = async (): Promise<string[]> => {
    if (!hasFunction('getRoots')) {
        return [];
    }
    const roots = await nativeModule().getRoots();
    return Array.isArray(roots) ? roots.filter((root) => typeof root === 'string') : [];
};

/**
 * Reads one PUBLIC property of the OS by its name: for a property that a later OS version adds, before
 * a store build has it in the snapshot. Public API only: the name must be one of the documentation of
 * the OS. The native side refuses a name that starts with an underscore, a name that is not a property,
 * a getter with arguments and every type that is not a plain value; it never throws.
 * Always resolves (never rejects): { available: true, value, type } or { available: false, reason }.
 */
const read = async (root: string, name: string): Promise<ScreenFactsReadResult> => {
    if (!hasFunction('read')) {
        return notSupported();
    }
    try {
        const result = await nativeModule().read(root, name);
        if (!isObject(result) || typeof result.available !== 'boolean') {
            return { available: false, reason: 'exception' };
        }
        if (result.available) {
            return { available: true, value: result.value ?? null, type: String(result.type ?? '') };
        }
        return {
            available: false,
            reason: typeof result.reason === 'string' ? (result.reason as ScreenFactsReadReason) : 'exception',
            ...(typeof result.type === 'string' ? { type: result.type } : {}),
        };
    } catch {
        return { available: false, reason: 'exception' };
    }
};

/**
 * The value of `read`, or undefined when it is not available.
 */
const readValue = async (root: string, name: string): Promise<ScreenFactsValue | undefined> => {
    const result = await read(root, name);
    return result.available ? result.value : undefined;
};

/**
 * The values that JS gave for the native device rules (iOS).
 */
const getLayoutRules = async (): Promise<ScreenFactsLayoutRulesState> => {
    if (!hasFunction('getLayoutRules')) {
        return { supported: false, stored: {} };
    }
    return asLayoutRulesState(await nativeModule().getLayoutRules());
};

/**
 * Gives values for the native device rules (iOS). `rules` takes the place of everything that was stored;
 * a value that is not valid is left out; an empty object removes everything (the native values are used
 * again). The values are kept on the device until they are set again: the orientations and the window
 * size request are used at once, the iPad layout size at the next start of the JS side.
 */
const setLayoutRules = async (rules: ScreenFactsLayoutRules): Promise<ScreenFactsLayoutRulesState> => {
    if (!hasFunction('setLayoutRules')) {
        return { supported: false, stored: {} };
    }
    return asLayoutRulesState(await nativeModule().setLayoutRules(isObject(rules) ? rules : {}));
};

const resetLayoutRules = (): Promise<ScreenFactsLayoutRulesState> => {
    return setLayoutRules({});
};

/* Helpers (no native call) ================================================== */
/**
 * The paths of the facts that differ between two snapshots ('window.safeAreaInsets.top'). The sequence
 * number is left out.
 */
const diff = (before: unknown, after: unknown): string[] => {
    const changed: string[] = [];
    const walk = (a: unknown, b: unknown, path: string) => {
        if (a === b) {
            return;
        }
        if (isObject(a) && isObject(b)) {
            const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
            Array.from(keys)
                .sort()
                .forEach((key) => {
                    if (path === '' && key === 'seq') {
                        return;
                    }
                    walk(a[key], b[key], path === '' ? key : `${path}.${key}`);
                });
            return;
        }
        if (Array.isArray(a) && Array.isArray(b)) {
            if (a.length !== b.length) {
                changed.push(path);
                return;
            }
            a.forEach((item, index) => walk(item, b[index], `${path}.${index}`));
            return;
        }
        changed.push(path);
    };
    walk(before, after, '');
    return changed;
};

/**
 * The number of units of the snapshot in one layout unit of React Native: 1 on iOS (points), the density
 * on Android (pixels per dp).
 */
const unitsPerLayoutUnit = (snapshot: ScreenFactsSnapshot): number => {
    if (snapshot?.unit !== 'px') {
        return 1;
    }
    const { density } = snapshot;
    return typeof density === 'number' && Number.isFinite(density) && density > 0 ? density : 1;
};

/**
 * A size, a rectangle or insets of the snapshot in the layout units of React Native (points / dp).
 */
const toLayoutUnits = <T extends { [key: string]: number | null } | null | undefined>(
    snapshot: ScreenFactsSnapshot,
    value: T,
): T => {
    if (!isObject(value)) {
        return value;
    }
    const scale = unitsPerLayoutUnit(snapshot);
    const result: { [key: string]: number | null } = {};
    Object.keys(value).forEach((key) => {
        const number = value[key];
        result[key] = typeof number === 'number' ? number / scale : number;
    });
    return result as T;
};

/**
 * The edge of the vertical bar of the system, from the raw trait value of the window: the same decision
 * as the native rule (DeviceUtils.m, XamanVerticalBarEdge). 1 leading, 2 trailing, 0 for no vertical bar
 * (every phone but a fold phone with a vertical bar; iOS before 27.1; Android).
 */
const verticalBarEdgeOf = (snapshot: ScreenFactsSnapshot | undefined): 0 | 1 | 2 => {
    const edge = snapshot?.verticalBar?.windowEdge;
    return edge === VerticalBarEdge.leading || edge === VerticalBarEdge.trailing ? edge : 0;
};

/* Export ==================================================================== */
const ScreenFacts = {
    isAvailable,
    getSnapshot,
    getSnapshotSync,
    addListener,
    getRoots,
    read,
    readValue,
    getLayoutRules,
    setLayoutRules,
    resetLayoutRules,
    diff,
    unitsPerLayoutUnit,
    toLayoutUnits,
    verticalBarEdgeOf,
};

export default ScreenFacts;
