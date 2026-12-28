/**
 * The options sheet: one bottom sheet with content from the caller. Exactly one answer, one time: the action of
 * the chosen button after the sheet is closed, else `onClose`.
 */
import React from 'react';
import renderer, { act, ReactTestRenderer } from 'react-test-renderer';
import { Image, ScrollView, Text } from 'react-native';
import { Navigation } from 'react-native-navigation';

import { Navigator } from '@common/helpers/navigator';
import { AppScreens } from '@common/constants';

import OptionsSheetOverlay from '../OptionsSheetOverlay';
import { Props } from '../types';

let mockPanel: any;
jest.mock('@components/General', () => {
    const ReactActual = require('react');
    const { View, TouchableOpacity } = require('react-native');
    class ActionPanel extends ReactActual.Component<any> {
        slideDown = jest.fn(() => {
            const { onCloseRequest, onSlideDown } = this.props;
            onCloseRequest?.();
            onSlideDown?.();
        });

        snapTo = jest.fn();

        render() {
            mockPanel = this;
            const { children, testID } = this.props;
            return <View testID={testID}>{children}</View>;
        }
    }
    return { ActionPanel, TouchableDebounce: TouchableOpacity };
});
jest.mock('@common/helpers/navigator', () => ({ Navigator: { dismissOverlay: jest.fn() } }));

let commandListener: (name: string, params: any) => void;
const removeListener = jest.fn();

const actions = { primary: jest.fn(), light: jest.fn(), destructive: jest.fn() };
const onClose = jest.fn();
const props = (changes: Partial<Props> = {}): Props => ({
    testID: 'sheet',
    image: 5 as any,
    title: 'The title',
    body: 'The body',
    buttons: [
        { label: 'Main', explanation: 'Main does this', kind: 'primary', testID: 'b-main', onPress: actions.primary },
        { label: 'Other', kind: 'light', testID: 'b-other', onPress: actions.light },
        {
            label: 'Take away', explanation: 'It is gone then', kind: 'destructive', testID: 'b-remove',
            onPress: actions.destructive,
        },
        { label: 'Not now', kind: 'text', testID: 'b-close' },
    ],
    onClose,
    ...changes,
});

let tree: ReactTestRenderer;
const open = (changes: Partial<Props> = {}) => {
    act(() => {
        // eslint-disable-next-line react/jsx-props-no-spreading
        tree = renderer.create(<OptionsSheetOverlay {...props(changes)} />);
    });
};
const touchable = (testID: string) => tree.root.findAll(
    (node) => node.props.testID === testID && typeof node.props.onPress === 'function',
)[0];
const press = async (testID: string) => {
    await act(async () => {
        touchable(testID).props.onPress();
        await Promise.resolve();
        await Promise.resolve();
    });
};
const flatStyle = (style: any): any => Object.assign({}, ...[].concat(style).flat(9).filter(Boolean));

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(Navigator.dismissOverlay).mockResolvedValue(true as any);
    jest.spyOn(Navigation, 'events').mockReturnValue({
        registerCommandListener: jest.fn((listener) => {
            commandListener = listener;
            return { remove: removeListener };
        }),
    } as any);
});
afterEach(() => {
    act(() => tree?.unmount());
    jest.restoreAllMocks();
});

describe('options sheet', () => {
    it('shows the content of the caller, in order: image, title, body, the buttons with their lines', () => {
        open();
        expect(tree.root.findAllByType(Image)[0].props.source).toBe(5);
        const texts = tree.root.findAllByType(Text).map((node) => node.props.children);
        expect(texts).toEqual([
            'The title', 'The body', 'Main', 'Main does this', 'Other', 'Take away', 'It is gone then', 'Not now',
        ]);
        expect(tree.root.findAllByProps({ testID: 'sheet' }).length).toBeGreaterThan(0);
    });

    it('no image and no body: only the title and the buttons', () => {
        open({ image: undefined, body: undefined });
        expect(tree.root.findAllByType(Image)).toHaveLength(0);
        expect(tree.root.findAllByType(Text)[1].props.children).toBe('Main');
    });

    it('screen reader: the title is a header, a button has its label and its line as the hint', () => {
        open();
        expect(tree.root.findAllByType(Text)[0].props.accessibilityRole).toBe('header');
        expect(touchable('b-main').props).toMatchObject({
            accessibilityRole: 'button', accessibilityLabel: 'Main', accessibilityHint: 'Main does this',
        });
        expect(touchable('b-other').props.accessibilityHint).toBeUndefined();
        // the line is not read a second time
        const line = tree.root.findAllByProps({ testID: 'b-main-explanation' })[0];
        expect(line.props).toMatchObject({ accessible: false, importantForAccessibility: 'no' });
    });

    it('the look per kind: only the main button is filled, the destructive one has red text', () => {
        open();
        const fill = (id: string) => flatStyle(touchable(id).props.style).backgroundColor;
        const ink = (id: string) => flatStyle(touchable(id).findByType(Text).props.style).color;
        expect(fill('b-main')).not.toBe(fill('b-remove'));
        expect(fill('b-other')).toBe(fill('b-remove'));
        expect(ink('b-remove')).not.toBe(ink('b-other'));
        expect(ink('b-remove')).toBe(require('@services/StyleService').default.value('$red'));
        // the texts follow the font scale of the phone
        expect(touchable('b-main').findByType(Text).props.allowFontScaling).not.toBe(false);
    });

    it.each([
        ['b-main', 'primary'], ['b-other', 'light'], ['b-remove', 'destructive'],
    ] as const)('button %s: the sheet closes, then its action runs, one time; no onClose', async (id, kind) => {
        open();
        await press(id);
        expect(mockPanel.slideDown).toHaveBeenCalledTimes(1);
        expect(Navigator.dismissOverlay).toHaveBeenCalledWith(AppScreens.Overlay.OptionsSheet);
        expect(actions[kind]).toHaveBeenCalledTimes(1);
        expect(onClose).not.toHaveBeenCalled();
        // a second press, and the unmount, give no second answer
        await press('b-other');
        act(() => tree.unmount());
        const calls = Object.values(actions).reduce((sum, action) => sum + action.mock.calls.length, 0);
        expect(calls).toBe(1);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('the action runs after the close of the overlay, not before', async () => {
        const order: string[] = [];
        jest.mocked(Navigator.dismissOverlay).mockImplementation(async () => {
            order.push('closed');
            return true as any;
        });
        actions.primary.mockImplementationOnce(() => order.push('action'));
        open();
        await press('b-main');
        expect(order).toEqual(['closed', 'action']);
    });

    it('the button with no action closes the sheet: onClose, no action', async () => {
        open();
        await press('b-close');
        expect(Navigator.dismissOverlay).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
        Object.values(actions).forEach((action) => expect(action).not.toHaveBeenCalled());
    });

    it('backdrop or drag (the panel slid down): onClose, no action', async () => {
        open();
        await act(async () => {
            mockPanel.props.onCloseRequest();
            mockPanel.props.onSlideDown();
            await Promise.resolve();
        });
        expect(onClose).toHaveBeenCalledTimes(1);
        // a press that comes while the sheet goes away is not a choice
        await press('b-remove');
        expect(actions.destructive).not.toHaveBeenCalled();
    });

    it('the Back key (the overlay is taken away with no call to the sheet): onClose, one time', () => {
        open();
        act(() => tree.unmount());
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(removeListener).toHaveBeenCalled();
        Object.values(actions).forEach((action) => expect(action).not.toHaveBeenCalled());
    });

    it('the lock screen comes: the sheet closes with no choice', async () => {
        open();
        await act(async () => {
            commandListener('showOverlay', { layout: { id: AppScreens.Overlay.Lock } });
            await Promise.resolve();
        });
        expect(Navigator.dismissOverlay).toHaveBeenCalledWith(AppScreens.Overlay.OptionsSheet);
        expect(onClose).toHaveBeenCalledTimes(1);
        await press('b-main');
        expect(actions.primary).not.toHaveBeenCalled();
    });

    it('another overlay comes: the sheet stays', () => {
        open();
        act(() => commandListener('showOverlay', { layout: { id: AppScreens.Overlay.Alert } }));
        expect(Navigator.dismissOverlay).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('the height follows the content; long content stays below the screen height and scrolls', () => {
        open();
        const first = mockPanel.props.height;
        const scroll = tree.root.findByType(ScrollView);
        act(() => scroll.props.onContentSizeChange(300, 380));
        expect(mockPanel.props.height).toBe(393);
        expect(mockPanel.props.height).not.toBe(first);
        expect(mockPanel.snapTo).toHaveBeenCalledWith(1);
        expect(tree.root.findAllByType(Image)).toHaveLength(1);
        act(() => scroll.props.onContentSizeChange(300, 5000));
        // a small screen: the image goes, the texts and the buttons stay
        expect(tree.root.findAllByType(Image)).toHaveLength(0);
        act(() => scroll.props.onContentSizeChange(300, 500));
        expect(tree.root.findAllByType(Image)).toHaveLength(0);
        act(() => scroll.props.onContentSizeChange(300, 5000));
        const { AppSizes } = require('@theme');
        expect(mockPanel.props.height).toBe(AppSizes.screen.height * 0.9);
        // the end of the content is above the part of the panel that is below the screen
        expect(flatStyle(scroll.props.contentContainerStyle).paddingBottom).toBeGreaterThanOrEqual(40);
    });
});
