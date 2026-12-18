import React, { useContext } from 'react';
import renderer, { act } from 'react-test-renderer';
import { Dimensions, NativeModules } from 'react-native';

import { AndroidOverlayEndContext } from '../androidWindowContext';
import { OVERLAY_TO_SCREEN_END, withAndroidWindowLayout } from '../androidWindowLayout';

/**
 * An overlay with a dimmed backdrop, on a phone with gesture navigation: the native side gives it the whole screen,
 * and the wrapper keeps the content in the room that it always had, above the navigation area.
 */
const mockSizes: { safeAreaBottomInset?: number } = {};
jest.mock('../androidMultiWindow', () => ({
    getAndroidMultiWindowState: () => undefined,
    subscribeAndroidMultiWindowState: () => ({ remove: () => {} }),
}));
jest.mock('react-native', () => ({
    View: 'NativeView',
    Dimensions: { get: jest.fn(), addEventListener: jest.fn() },
    NativeModules: { DeviceUtilsModule: {} },
    Platform: { OS: 'android' },
    PixelRatio: { get: () => 2 },
}));
jest.mock('@theme', () => ({
    AppSizes: {
        screen: { uncorrectedWidth: 360, height: 640 },
        get safeAreaBottomInset() { return mockSizes.safeAreaBottomInset; },
    },
}));
jest.mock('@components/General/FoldPhoneExtraPanel/FoldPhoneExtraPanel', () => 'ExtraPanel');

beforeEach(() => {
    NativeModules.DeviceUtilsModule.supportsAndroidWindowLayout = true;
    (Dimensions.get as jest.Mock).mockReturnValue({ width: 360, height: 640 });
    (Dimensions.addEventListener as jest.Mock).mockReturnValue({ remove: jest.fn() });
});

const seen: number[] = [];
const screenNamed = (screenName: string) => {
    const Content = () => { seen.push(useContext(AndroidOverlayEndContext)); return null; };
    return Object.assign(Content, { screenName });
};
const mount = (screenName: string, inset: number | undefined, componentType = 'OVERLAY') => {
    mockSizes.safeAreaBottomInset = inset;
    seen.length = 0;
    const Wrapped = withAndroidWindowLayout<{ componentType: string }>(screenNamed(screenName) as any);
    let tree: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<Wrapped componentType={componentType} />); });
    const json = tree!.toJSON() as renderer.ReactTestRendererJSON;
    act(() => tree.unmount());
    return json;
};
const flat = (style: any) => Object.assign({}, ...[].concat(style).filter(Boolean));

it('gesture navigation: the overlay has the whole screen, its content stays above the navigation area', () => {
    const outer = mount('overlay.Alert', 24);
    expect(outer.props).toMatchObject({
        testID: 'android-overlay-screen-end', nativeID: OVERLAY_TO_SCREEN_END, collapsable: false,
        pointerEvents: 'box-none', style: { flex: 1 },
    });
    const [layout] = outer.children as renderer.ReactTestRendererJSON[];
    expect(outer.children).toHaveLength(1);
    expect(layout.props.testID).toBe('android-window-layout');
    // the room of the content: the screen without the navigation area, as the native padding gave it before
    expect(flat(layout.props.style)).toEqual({ flex: 1, marginBottom: 24 });
    expect(layout.props.nativeID).toBeUndefined();
    // the overlay knows how far its backdrop goes on
    expect(seen[seen.length - 1]).toBe(24);
});

it.each([
    ['a navigation area with buttons', 'overlay.Alert', 48, 'OVERLAY'],
    ['no navigation area', 'overlay.Alert', 0, 'OVERLAY'],
    ['no value', 'overlay.Alert', undefined, 'OVERLAY'],
    ['an overlay that is not in the list', 'overlay.lock', 24, 'OVERLAY'],
    ['a screen, not an overlay', 'overlay.Alert', 24, 'COMPONENT'],
])('%s: the tree that it always had', (_name, screen, inset, type) => {
    const layout = mount(screen as string, inset as number | undefined, type as string);
    expect(layout.props.testID).toBe('android-window-layout');
    expect(layout.props.style).toEqual({ flex: 1 });
    expect(layout.props.nativeID).toBeUndefined();
    expect(seen[seen.length - 1]).toBe(0);
});

it('a bottom panel keeps its own mark and gets no room taken off', () => {
    const layout = mount('overlay.HomeActions', 24);
    expect(layout.props.testID).toBe('android-window-layout');
    expect(layout.props.nativeID).toBe(OVERLAY_TO_SCREEN_END);
    expect(layout.props.style).toEqual({ flex: 1 });
    expect(seen[seen.length - 1]).toBe(0);
});
