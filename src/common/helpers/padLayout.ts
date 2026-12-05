/**
 * The app on an iPad (issues 553 and 706, docs/ipad.md): what the native side tells about it, and the layout
 * the app takes there.
 *
 * In a file of its own, without the other device helpers: the sizes of the app (theme/sizes.ts) are made from it.
 */
import { Dimensions, NativeModules, Platform } from 'react-native';

const positive = (value: unknown): number => {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
};

/**
 * The device is an iPad. The app is an iPhone app there, in a window of the system. False on every phone.
 * @returns boolean
 */
const IsPadDevice = (): boolean => {
    return Platform.OS === 'ios' && NativeModules.DeviceUtilsModule?.isPadDevice === true;
};

// The lowest shape the layout takes: that of the iPhone SE (375 x 667), the lowest phone the app is made for.
const PAD_SHAPE_MIN = 667 / 375;
// The highest shape: a window that is higher than this gets the app in its middle. The highest windows of iPadOS
// 27.2 are below it: 372 x 1133 (the first window on an iPad mini, 3.05) and 375 x 1366 (the narrowest window on
// an iPad Pro 12.9, 3.64).
const PAD_SHAPE_MAX = 4;
// The narrowest layout: the iPhone SE. The widest is the size the native side tells (an iPhone Pro Max).
const PAD_WIDTH_MIN = 375;

/**
 * iPad (iPadOS 27): the layout for a window. Issue 706.
 *
 * The app has one phone layout per start. It takes the shape of the window the app starts in, so that the layout,
 * made larger or smaller as a whole (sideSafeArea.tsx, padBoxFor), fills that window: no free band above and below
 * the app in the high window that iPadOS gives at first.
 * - width: that of the window, but a width the app has on a phone: 375 to the width the native side tells (430).
 * - height: the width times the shape of the window (height / width). Not lower than the shape of an iPhone SE: a
 *   window that is wider than that has the app in its middle, over its whole height.
 * base: what the native side tells (the largest phone layout). window: the window at this moment.
 * @returns {width, height}
 */
const padLayoutFor = (
    base: { width: number; height: number },
    window: { width?: number; height?: number },
): { width: number; height: number } => {
    const windowWidth = positive(window?.width);
    const windowHeight = positive(window?.height);
    if (windowWidth <= 0 || windowHeight <= 0) {
        return { width: base.width, height: base.height };
    }
    const width = Math.round(Math.min(Math.max(windowWidth, Math.min(PAD_WIDTH_MIN, base.width)), base.width));
    const shape = Math.min(Math.max(windowHeight / windowWidth, PAD_SHAPE_MIN), PAD_SHAPE_MAX);
    // a whole number, and not more than the shape gives: the layout then has the width of the window, to the point
    return { width, height: Math.floor(width * shape + 0.001) };
};

// The layout of this start of the app. Made once: the sizes of the app (theme/sizes.ts) are made from it one time.
let layoutOfThisStart: { width: number; height: number } | undefined;

/**
 * iPad (iPadOS 27): the size the app is laid out for. The window of the app is a real window there: the user can
 * change its size, and it has another shape when the iPad turns. The app keeps one layout, that of a phone, made
 * for the window it starts in (padLayoutFor), and shows it as a whole in the window of each moment
 * (sideSafeArea.tsx).
 * Undefined on every phone, and on an iPad whose system gives the app the screen of a phone (older iPadOS, and
 * iPadOS 27 with "Full Screen Apps").
 * @returns {width, height} | undefined
 */
const GetPadLayout = (): { width: number; height: number } | undefined => {
    if (!IsPadDevice()) {
        return undefined;
    }
    const width = positive(NativeModules.DeviceUtilsModule?.padLayout?.width);
    const height = positive(NativeModules.DeviceUtilsModule?.padLayout?.height);
    if (width <= 0 || height <= 0) {
        return undefined;
    }
    if (!layoutOfThisStart) {
        const window = Dimensions.get('window');
        if (!(positive(window?.width) > 0 && positive(window?.height) > 0)) {
            // no window yet: the size of the native side, and ask again at the next call
            return { width, height };
        }
        layoutOfThisStart = padLayoutFor({ width, height }, window);
    }
    return layoutOfThisStart;
};

/**
 * Forgets the layout of this start. For tests only: the app makes its layout one time.
 */
const ForgetPadLayout = () => {
    layoutOfThisStart = undefined;
};

export { IsPadDevice, GetPadLayout, ForgetPadLayout, padLayoutFor };
