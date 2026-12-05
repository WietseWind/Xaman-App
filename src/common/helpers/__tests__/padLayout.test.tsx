/**
 * The app on an iPad (issues 553 and 706).
 *
 * The app is an iPhone app. iPadOS 27 runs it in a window that the user can resize and that changes when the iPad
 * turns. The app keeps one phone layout there, made for the shape of the window it starts in, and shows it as a
 * whole in the window of each moment. Every phone must get exactly what it got before: no layout size, the insets
 * of the native side, the screen as it is.
 */
import React, { Component } from 'react';
import { Dimensions, NativeModules, Platform, Text } from 'react-native';
import renderer from 'react-test-renderer';

import { GetLayoutInsets, GetUsableWindowWidth, IsFoldPhone } from '../device';
import { ForgetPadLayout, GetPadLayout, IsPadDevice, padLayoutFor } from '../padLayout';
import { padBoxFor, SideSafeAreaContext, withSideInsets } from '../sideSafeArea';

const originalOS = Platform.OS;

type Device = {
    platform?: string;
    isPad?: unknown;
    pad?: unknown;
    insets?: any;
    window?: { width: number; height: number };
    screen?: { width: number; height: number };
};

const apply = ({ platform = 'ios', isPad, pad, insets = { top: 47, bottom: 34 }, window, screen }: Device) => {
    // the app makes its layout one time per start: each case here is a start
    ForgetPadLayout();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => platform });
    const native = NativeModules.DeviceUtilsModule;
    native.layoutInsets = insets;
    delete native.verticalBarEdge;
    if (isPad === undefined) {
        delete native.isPadDevice;
    } else {
        native.isPadDevice = isPad;
    }
    if (pad === undefined) {
        delete native.padLayout;
    } else {
        native.padLayout = pad;
    }
    const win = window || { width: 390, height: 844 };
    jest.spyOn(Dimensions, 'get').mockImplementation(
        (dim: string) => ({ ...(dim === 'screen' && screen ? screen : win), scale: 2, fontScale: 1 }) as any,
    );
};

afterEach(() => {
    ForgetPadLayout();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
    delete NativeModules.DeviceUtilsModule.isPadDevice;
    delete NativeModules.DeviceUtilsModule.padLayout;
    jest.restoreAllMocks();
});

describe('a phone: no iPad, no layout size, everything as it was', () => {
    it('the native side sends nothing about an iPad (Android, older native code)', () => {
        apply({});
        expect(IsPadDevice()).toBe(false);
        expect(GetPadLayout()).toBeUndefined();
        expect(GetLayoutInsets()).toEqual({ top: 47, bottom: 34, left: 0, right: 0 });
        expect(GetUsableWindowWidth()).toBe(390);
    });

    it('an iPhone: the native side sends false and a size of 0', () => {
        apply({ isPad: false, pad: { width: 0, height: 0 } });
        expect(IsPadDevice()).toBe(false);
        expect(GetPadLayout()).toBeUndefined();
        expect(GetLayoutInsets()).toEqual({ top: 47, bottom: 34, left: 0, right: 0 });
    });

    it('a layout size without the iPad mark is not used, and no value but true is the mark', () => {
        [undefined, false, 0, 1, 'true', null].forEach((isPad) => {
            apply({ isPad, pad: { width: 430, height: 932 } });
            expect(IsPadDevice()).toBe(false);
            expect(GetPadLayout()).toBeUndefined();
        });
    });

    it('Android never is an iPad', () => {
        apply({ platform: 'android', isPad: true, pad: { width: 430, height: 932 } });
        expect(IsPadDevice()).toBe(false);
        expect(GetPadLayout()).toBeUndefined();
    });
});

describe('an iPad whose system gives the app the screen of a phone (older iPadOS)', () => {
    it('is an iPad without a layout size: the app is laid out as on a phone', () => {
        apply({
            isPad: true,
            pad: { width: 0, height: 0 },
            insets: { top: 20, bottom: 25, left: 0, right: 0 },
            window: { width: 390, height: 844 },
        });
        expect(IsPadDevice()).toBe(true);
        expect(GetPadLayout()).toBeUndefined();
        expect(GetLayoutInsets()).toEqual({ top: 20, bottom: 25, left: 0, right: 0 });
        expect(GetUsableWindowWidth()).toBe(390);
    });

    it('a size that is no positive number is no size', () => {
        [{ width: 430 }, { width: -1, height: 932 }, { width: '430', height: 932 }, null, 'x'].forEach((pad) => {
            apply({ isPad: true, pad });
            expect(GetPadLayout()).toBeUndefined();
        });
    });
});

describe('an iPad with a window of its own (iPadOS 27)', () => {
    const PRO = { isPad: true, pad: { width: 430, height: 932 }, screen: { width: 1032, height: 1376 } };

    it('has a layout of the width of a phone and the shape of the window it starts in', () => {
        apply({ ...PRO, window: { width: 516, height: 1376 } });
        expect(GetPadLayout()).toEqual({ width: 430, height: 1146 });
        // the tab icons are made for the width of the layout, not for that of the window
        expect(GetUsableWindowWidth()).toBe(430);
    });

    it('keeps that layout for the whole run, whatever the window does afterwards', () => {
        apply({ ...PRO, window: { width: 516, height: 1376 } });
        const atStart = GetPadLayout();
        // the iPad turns, the user makes the window small
        [
            { width: 516, height: 1032 },
            { width: 375, height: 486 },
            { width: 1032, height: 1376 },
        ].forEach((window) => {
            jest.spyOn(Dimensions, 'get').mockImplementation(() => ({ ...window, scale: 2, fontScale: 1 }) as any);
            expect(GetPadLayout()).toBe(atStart);
            expect(GetUsableWindowWidth()).toBe(430);
        });
    });

    it('no window size yet: the size of the native side, and the layout is made at the next ask', () => {
        apply({ ...PRO, window: { width: 0, height: 0 } });
        expect(GetPadLayout()).toEqual({ width: 430, height: 932 });
        const later = { width: 410, height: 1180, scale: 2, fontScale: 1 };
        jest.spyOn(Dimensions, 'get').mockImplementation(() => later as any);
        expect(GetPadLayout()).toEqual({ width: 410, height: 1180 });
    });

    it('is never taken for a fold phone, however wide its window is', () => {
        apply({ ...PRO, window: { width: 516, height: 1376 }, screen: { width: 390, height: 844 } });
        expect(IsFoldPhone()).toBe(false);
    });

    it('iPad Pro, started in portrait: the insets of the window', () => {
        apply({ ...PRO, insets: { top: 47, bottom: 34, left: 0, right: 0 } });
        expect(GetLayoutInsets()).toEqual({ top: 47, bottom: 34, left: 0, right: 0 });
    });

    it('iPad Pro, started in landscape: the same insets (the top inset is on the sides there)', () => {
        apply({ ...PRO, insets: { top: 20, bottom: 20, left: 47, right: 47 } });
        expect(GetLayoutInsets()).toEqual({ top: 47, bottom: 34, left: 0, right: 0 });
    });

    it('an iPad with a home button: the plain status bar and no bottom inset, in portrait and in landscape', () => {
        apply({ ...PRO, insets: { top: 20, bottom: 0, left: 0, right: 0 } });
        expect(GetLayoutInsets()).toEqual({ top: 20, bottom: 0, left: 0, right: 0 });
        apply({ ...PRO, insets: { top: 0, bottom: 0, left: 0, right: 0 } });
        expect(GetLayoutInsets()).toEqual({ top: 20, bottom: 0, left: 0, right: 0 });
    });
});

describe('the layout for a window (issue 706)', () => {
    const BASE = { width: 430, height: 932 };
    // [window] -> [layout]. The windows are those of the iPadOS 27.2 simulators.
    const CASES: [string, [number, number], [number, number]][] = [
        ['iPad Pro 13, first window', [516, 1376], [430, 1146]],
        ['iPad Pro 13, first window, landscape', [516, 1032], [430, 860]],
        ['iPad Pro 12.9, first window', [512, 1366], [430, 1147]],
        ['iPad Pro 12.9, first window, landscape', [512, 1024], [430, 860]],
        ['iPad (A16), first window', [410, 1180], [410, 1180]],
        ['iPad (A16), first window, landscape', [410, 820], [410, 820]],
        ['iPad mini, first window', [372, 1133], [375, 1142]],
        ['iPad mini, first window, landscape', [375, 744], [375, 744]],
        ['iPad Pro 12.9, the narrowest window', [375, 1366], [375, 1366]],
        ['iPad Pro 12.9, a low window of the first width', [512, 486], [430, 764]],
        ['the size of an iPhone Pro Max', [430, 932], [430, 932]],
        ['the size of an iPhone SE', [375, 667], [375, 667]],
        ['the smallest window of iPadOS', [375, 486], [375, 667]],
        ['as large as the screen of an iPad Pro 12.9 (iPadOS 27.2 gives no such window)', [1024, 1366], [430, 764]],
        ['the same in landscape', [1366, 1024], [430, 764]],
        ['as large as the screen of an iPad (A16), landscape', [1180, 820], [430, 764]],
        ['a low, wide window', [900, 500], [430, 764]],
    ];

    it.each(CASES)('%s', (_name, [windowWidth, windowHeight], [width, height]) => {
        const layout = padLayoutFor(BASE, { width: windowWidth, height: windowHeight });
        expect(layout).toEqual({ width, height });
        // a width the app has on a phone, and never a lower shape than the iPhone SE
        expect(layout.width).toBeGreaterThanOrEqual(375);
        expect(layout.width).toBeLessThanOrEqual(430);
        expect(layout.height / layout.width).toBeGreaterThanOrEqual(667 / 375 - 0.01);
        expect(layout.height / layout.width).toBeLessThanOrEqual(4 + 0.01);
    });

    it.each(CASES)('%s: shown as a whole, and it reaches two opposite edges of the window', (_name, win, size) => {
        const window = { width: win[0], height: win[1] };
        const layout = { width: size[0], height: size[1] };
        const box = padBoxFor(window, layout);
        const drawn = { width: layout.width * box.scale, height: layout.height * box.scale };
        expect(drawn.width).toBeLessThanOrEqual(window.width + 0.001);
        expect(drawn.height).toBeLessThanOrEqual(window.height + 0.001);
        const fillsWidth = Math.abs(drawn.width - window.width) < 0.001;
        const fillsHeight = Math.abs(drawn.height - window.height) < 0.001;
        expect(fillsWidth || fillsHeight).toBe(true);
        // a window that is not wider in shape than an iPhone SE and not higher than 4 : 1 is filled: no free band
        // above and below the app (less than a point: the height of the layout is a whole number)
        const shape = window.height / window.width;
        if (shape >= 667 / 375 && shape <= 4) {
            expect(window.height - drawn.height).toBeLessThan(1.5);
            expect(fillsWidth).toBe(true);
            expect(box.below).toBe(0);
        }
    });

    it('a window that is higher than 4 : 1: the layout has that highest shape', () => {
        expect(padLayoutFor(BASE, { width: 375, height: 1600 })).toEqual({ width: 375, height: 1500 });
    });

    it('no window size: the size of the native side', () => {
        [{}, { width: 0, height: 0 }, { width: 516 }, { width: NaN, height: 1376 }, { width: -5, height: 10 }].forEach(
            (window) => {
                expect(padLayoutFor(BASE, window as any)).toEqual(BASE);
            },
        );
    });

    it('a native size that is narrower than an iPhone SE is the width', () => {
        expect(padLayoutFor({ width: 320, height: 568 }, { width: 516, height: 1376 })).toEqual({
            width: 320,
            height: 853,
        });
    });
});

describe('the place of the layout box in the window', () => {
    const LAYOUT = { width: 430, height: 932 };

    it('a window of the size of the layout: the box is the window', () => {
        expect(padBoxFor({ width: 430, height: 932 }, LAYOUT)).toEqual({
            left: 0,
            top: 0,
            width: 430,
            height: 932,
            scale: 1,
            below: 0,
        });
    });

    it('a window of the same shape and another size: the box fills it, made larger or smaller', () => {
        const large = padBoxFor({ width: 860, height: 1864 }, LAYOUT);
        expect([large.scale, large.below]).toEqual([2, 0]);
        // the box keeps its own size for the layout; its middle is the middle of the window
        expect([large.width, large.height]).toEqual([430, 932]);
        expect(large.left + large.width / 2).toBe(860 / 2);
        expect(large.top + large.height / 2).toBe(1864 / 2);
        const small = padBoxFor({ width: 215, height: 466 }, LAYOUT);
        expect([small.scale, small.below]).toEqual([0.5, 0]);
        expect(small.left + small.width / 2).toBe(215 / 2);
        expect(small.top + small.height / 2).toBe(466 / 2);
    });

    it('a window that got higher after the start: the box has the width of the window and is in the middle', () => {
        // started in landscape (512 x 1024, layout 430 x 860), then the iPad turned to portrait
        const box = padBoxFor({ width: 512, height: 1366 }, { width: 430, height: 860 });
        expect(box.scale).toBeCloseTo(512 / 430, 6);
        const free = (1366 - 860 * box.scale) / 2;
        expect(box.top + box.height / 2).toBe(1366 / 2);
        // the free part under the box, in the sizes of the layout: a panel from the end of the screen starts at
        // the end of the window
        expect(box.below).toBeCloseTo(free / box.scale, 6);
        expect(box.below).toBeGreaterThan(100);
    });

    it('a window that got lower after the start: the box has the height of the window and is in the middle', () => {
        // started in portrait (512 x 1366, layout 430 x 1147), then the iPad turned to landscape
        const box = padBoxFor({ width: 512, height: 1024 }, { width: 430, height: 1147 });
        expect(box.scale).toBeCloseTo(1024 / 1147, 6);
        expect(box.left + box.width / 2).toBe(512 / 2);
        expect(box.below).toBe(0);
        expect(box.width * box.scale).toBeLessThan(512);
    });

    it('a smaller window: the whole box, made smaller around the middle of the window', () => {
        const box = padBoxFor({ width: 375, height: 486 }, LAYOUT);
        expect(box.scale).toBeCloseTo(486 / 932, 6);
        expect([box.width, box.height]).toEqual([430, 932]);
        expect(box.left + box.width / 2).toBe(375 / 2);
        expect(box.top + box.height / 2).toBe(486 / 2);
        expect(box.below).toBe(0);
        // what is drawn fits in the window
        expect(box.width * box.scale).toBeLessThanOrEqual(375);
        expect(box.height * box.scale).toBeLessThanOrEqual(486);
    });

    it('a window that is only too narrow, or only too low', () => {
        expect(padBoxFor({ width: 375, height: 932 }, LAYOUT).scale).toBeCloseTo(375 / 430, 6);
        expect(padBoxFor({ width: 516, height: 800 }, LAYOUT).scale).toBeCloseTo(800 / 932, 6);
    });

    it('no window size known yet: the box at its own size', () => {
        const box = padBoxFor({ width: 0 }, LAYOUT);
        expect(box).toEqual({ left: 0, top: 0, width: 430, height: 932, scale: 1, below: 0 });
    });
});

describe('a screen on the iPad: in the box, and it follows the window while the app runs', () => {
    class Screen extends Component<{ label: string }> {
        static screenName = 'app.Test';

        static options() {
            return { topBar: { visible: false } };
        }

        static contextType = SideSafeAreaContext;

        render() {
            const { label } = this.props;
            return <Text>{`${label} ${(this.context as { below: number }).below}`}</Text>;
        }
    }

    const LAYOUT = { width: 430, height: 932 };
    const NO_INSETS = { left: 0, right: 0 };

    const boxOf = (tree: renderer.ReactTestRenderer) => {
        const native = (tree.toJSON() as any) || {};
        const box = native.children[0];
        const { left, top, width, height, transform } = box.props.style;
        return { native: native.type, left, top, width, height, transform, text: box.children[0].children.join('') };
    };
    const tell = (tree: renderer.ReactTestRenderer, width: number, height: number, left = 0, right = 0) =>
        renderer.act(() =>
            (tree.toJSON() as any).props.onSideSafeAreaChange({ nativeEvent: { left, right, width, height, edge: 0 } }),
        );

    beforeEach(() => {
        apply({ isPad: true, pad: LAYOUT, window: { width: 516, height: 1376 } });
    });

    it('without a layout size and without a side safe area: the screen itself (every phone)', () => {
        expect(withSideInsets(Screen, NO_INSETS, { width: 390, height: 844 }, 0)).toBe(Screen);
        expect(withSideInsets(Screen, NO_INSETS, { width: 390, height: 844 }, 0, undefined)).toBe(Screen);
        expect(withSideInsets(Screen, NO_INSETS, { width: 390, height: 844 }, 0, { width: 0, height: 0 })).toBe(Screen);
    });

    it('is a box of the layout size, shown as large as the window lets it be, with the statics of the screen', () => {
        const Wrapped: any = withSideInsets(Screen, NO_INSETS, LAYOUT, 0, LAYOUT);
        expect(Wrapped).not.toBe(Screen);
        expect(Wrapped.screenName).toBe('app.Test');
        expect(Wrapped.options()).toEqual({ topBar: { visible: false } });
        const tree = renderer.create(<Wrapped label="a" />);
        // the window is 516 x 1376: the box has the width of the window, and 128 pt of the window are free above
        // and under it (128 / 1.2 in the sizes of the layout)
        const box = boxOf(tree);
        expect(box).toMatchObject({ native: 'SideSafeAreaView', left: 43, top: 222, width: 430, height: 932 });
        expect(box.transform).toEqual([{ scale: 516 / 430 }]);
        expect(box.text).toBe(`a ${(1376 - 932 * (516 / 430)) / 2 / (516 / 430)}`);
    });

    it('fills the window it was made for', () => {
        const layout = { width: 430, height: 1147 };
        const Wrapped = withSideInsets(Screen, NO_INSETS, layout, 0, layout);
        const tree = renderer.create(<Wrapped label="a" />);
        tell(tree, 430, 1147);
        expect(boxOf(tree)).toMatchObject({ left: 0, top: 0, width: 430, height: 1147, text: 'a 0' });
        expect(boxOf(tree).transform).toBeUndefined();
    });

    it('follows the window: resized by the user, turned to landscape, made small; the screen is not made again', () => {
        const Wrapped = withSideInsets(Screen, NO_INSETS, LAYOUT, 0, LAYOUT);
        const tree = renderer.create(<Wrapped label="a" />);
        const screen = tree.root.findByType(Screen).instance;

        // exactly the layout
        tell(tree, 430, 932);
        expect(boxOf(tree)).toMatchObject({ left: 0, top: 0, transform: undefined, text: 'a 0' });

        // the same shape, two times as large
        tell(tree, 860, 1864);
        expect(boxOf(tree)).toMatchObject({ left: 215, top: 466, width: 430, height: 932, text: 'a 0' });
        expect(boxOf(tree).transform).toEqual([{ scale: 2 }]);

        // landscape: the window has its top inset on the sides; the box does not move for it
        tell(tree, 430, 1024, 47, 47);
        expect(boxOf(tree)).toMatchObject({ left: 0, top: 46, width: 430, height: 932, transform: undefined });

        // a wide window: the box has the height of the window
        tell(tree, 1366, 1024);
        expect(boxOf(tree).transform).toEqual([{ scale: 1024 / 932 }]);
        expect(boxOf(tree).text).toBe('a 0');

        // the smallest window
        tell(tree, 375, 486);
        const small = boxOf(tree);
        expect(small.transform).toEqual([{ scale: 486 / 932 }]);
        expect([small.width, small.height, small.text]).toEqual([430, 932, 'a 0']);

        expect(tree.root.findByType(Screen).instance).toBe(screen);
    });
});
